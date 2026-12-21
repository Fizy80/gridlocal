"""Stripe Checkout, customer portal and webhook handling, over Stripe's REST API (no SDK).

Keys live only in Vercel env vars: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET (and the publishable key is not needed server side).
Prices are found by lookup key, so no price ids are stored anywhere:
  plan_<plan>_<monthly|annual>   e.g. plan_growth_annual
  <pack id>                      e.g. pack_10k
"""
import datetime as dt
import hashlib
import hmac
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

API = 'https://api.stripe.com/v1'
_PRICES = {}


def enabled():
    return bool(os.environ.get('STRIPE_SECRET_KEY'))


def test_mode():
    return os.environ.get('STRIPE_SECRET_KEY', '').startswith(('sk_test_', 'rk_test_'))


def _flat(value, prefix=''):
    out = []
    if isinstance(value, dict):
        for k, v in value.items():
            out += _flat(v, f'{prefix}[{k}]' if prefix else str(k))
    elif isinstance(value, (list, tuple)):
        for i, v in enumerate(value):
            out += _flat(v, f'{prefix}[{i}]')
    elif value is not None:
        out.append((prefix, str(value).lower() if isinstance(value, bool) else str(value)))
    return out


def call(method, path, params=None):
    key = os.environ.get('STRIPE_SECRET_KEY', '')
    query = urllib.parse.urlencode(_flat(params or {}))
    url = API + path + ('?' + query if method == 'GET' and query else '')
    req = urllib.request.Request(url, data=query.encode() if method == 'POST' else None, method=method,
                                 headers={'Authorization': 'Bearer ' + key, 'Content-Type': 'application/x-www-form-urlencoded'})
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            return json.load(response)
    except urllib.error.HTTPError as e:
        try:
            detail = json.load(e).get('error', {}).get('message', '')
        except Exception:
            detail = ''
        raise ValueError('Stripe refused the request%s' % (': ' + detail if detail else '.'))
    except urllib.error.URLError:
        raise ValueError('Could not reach Stripe. Try again in a moment.')


def price_id(lookup_key):
    if lookup_key in _PRICES:
        return _PRICES[lookup_key]
    found = call('GET', '/prices', {'lookup_keys': [lookup_key], 'active': True}).get('data') or []
    if not found:
        raise ValueError('This price is not set up in Stripe yet (%s).' % lookup_key)
    _PRICES[lookup_key] = found[0]['id']
    return _PRICES[lookup_key]


def _base(handler):
    proto = handler.headers.get('X-Forwarded-Proto') or 'https'
    return proto + '://' + (handler.headers.get('Host') or 'localhost')


def _customer_key(aid):
    return 'stripecust:' + aid


def _customer_of(c, aid):
    row = c.execute('SELECT results FROM serp_cache WHERE key=?', (_customer_key(aid),)).fetchone()
    return json.loads(row['results']).get('id') if row else None


def _put(c, key, value):
    c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET created=excluded.created, results=excluded.results',
              (key, time.time(), json.dumps(value)))


def _remember_customer(c, aid, customer):
    if customer:
        _put(c, _customer_key(aid), {'id': customer})
        _put(c, 'stripeaid:' + customer, {'aid': aid})


def _aid_for_customer(c, customer):
    row = c.execute('SELECT results FROM serp_cache WHERE key=?', ('stripeaid:' + str(customer),)).fetchone()
    return json.loads(row['results']).get('aid') if row else None


def checkout(handler, c, account, aid, data, plans, packs):
    """Create a Stripe Checkout Session and return its URL. The plan or credits are only granted by the webhook, after payment."""
    if not enabled():
        return handler.respond({'error': 'Checkout is not connected yet.'}, 503)
    kind = (data or {}).get('kind')
    base = _base(handler)
    params = {'client_reference_id': aid, 'success_url': base + '/?checkout=success', 'cancel_url': base + '/?checkout=cancel',
              'allow_promotion_codes': False}
    customer = _customer_of(c, aid)
    if customer:
        params['customer'] = customer
    else:
        params['customer_email'] = account['email']
    if kind == 'plan':
        plan, interval = data.get('plan'), data.get('interval', 'monthly')
        if plan not in plans or interval not in ('monthly', 'annual'):
            raise ValueError('Unknown plan.')
        meta = {'aid': aid, 'plan': plan, 'interval': interval}
        params.update(mode='subscription', line_items=[{'price': price_id('plan_%s_%s' % (plan, interval)), 'quantity': 1}],
                      metadata=meta, subscription_data={'metadata': meta})
    elif kind == 'pack':
        pack = next((k for k in packs if k['id'] == data.get('pack')), None)
        if not pack:
            raise ValueError('Unknown credit pack.')
        meta = {'aid': aid, 'pack': pack['id']}
        params.update(mode='payment', line_items=[{'price': price_id(pack['id']), 'quantity': 1}], metadata=meta, payment_intent_data={'metadata': meta})
        if not customer:
            params['customer_creation'] = 'always'
    else:
        raise ValueError('Choose a plan or a credit pack.')
    session = call('POST', '/checkout/sessions', params)
    return handler.respond({'url': session['url']})


def portal(handler, c, account, aid):
    if not enabled():
        return handler.respond({'error': 'Checkout is not connected yet.'}, 503)
    customer = _customer_of(c, aid)
    if not customer:
        return handler.respond({'error': 'No billing record yet. Subscribe or buy credits first.'}, 404)
    session = call('POST', '/billing_portal/sessions', {'customer': customer, 'return_url': _base(handler) + '/'})
    return handler.respond({'url': session['url']})


# ---- webhook ----
def verify(raw, header, secret, tolerance=300, now=None):
    parts = dict(p.split('=', 1) for p in (header or '').split(',') if '=' in p)
    stamp = parts.get('t', '')
    sigs = [p.split('=', 1)[1] for p in (header or '').split(',') if p.startswith('v1=')]
    if not stamp.isdigit() or not sigs or abs((now or time.time()) - int(stamp)) > tolerance:
        return False
    expected = hmac.new(secret.encode(), stamp.encode() + b'.' + raw, hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(expected, s) for s in sigs)


def _aid_from(c, obj):
    meta = obj.get('metadata') or {}
    if meta.get('aid'):
        return meta['aid']
    for holder in (obj.get('subscription_details') or {}, (obj.get('parent') or {}).get('subscription_details') or {}):
        if (holder.get('metadata') or {}).get('aid'):
            return holder['metadata']['aid']
    for line in ((obj.get('lines') or {}).get('data') or []):
        if (line.get('metadata') or {}).get('aid'):
            return line['metadata']['aid']
    if obj.get('client_reference_id'):
        return obj['client_reference_id']
    return _aid_for_customer(c, obj.get('customer'))


def handle_event(c, srv, extras, event):
    """Apply one verified Stripe event. Returns a short note. Raises ValueError when Stripe should retry."""
    kind, obj = event.get('type', ''), (event.get('data') or {}).get('object') or {}
    if kind == 'checkout.session.completed':
        aid = _aid_from(c, obj)
        if not aid or not c.execute('SELECT 1 FROM accounts WHERE id=?', (aid,)).fetchone():
            return 'unknown account'
        _remember_customer(c, aid, obj.get('customer'))
        meta = obj.get('metadata') or {}
        if obj.get('mode') == 'subscription' and meta.get('plan') in srv.PLANS:
            interval = 'annual' if meta.get('interval') == 'annual' else 'monthly'
            c.execute('UPDATE accounts SET plan=? WHERE id=?', (meta['plan'], aid))
            _put(c, 'billing:' + aid, {'interval': interval, 'since': dt.datetime.now(dt.timezone.utc).isoformat()})
            return 'plan ' + meta['plan'] + ' ' + interval
        if obj.get('mode') == 'payment' and obj.get('payment_status') == 'paid':
            pack = next((k for k in srv.CREDIT_PACKS if k['id'] == meta.get('pack')), None)
            if pack:
                srv.add_credits(c, aid, pack)   # also records the payment for commissions
                return 'pack ' + pack['id']
        return 'ignored checkout'
    if kind == 'invoice.paid':
        aid = _aid_from(c, obj)
        if not aid:
            raise ValueError('account not known yet')   # the checkout event may not have been processed; let Stripe retry
        paid = (obj.get('amount_paid') or 0) / 100.0
        line = (((obj.get('lines') or {}).get('data') or [{}])[0])
        yearly = ((line.get('price') or {}).get('recurring') or {}).get('interval') == 'year' or (line.get('plan') or {}).get('interval') == 'year'
        extras.record_payment(c, aid, paid, 'plan-annual' if yearly else 'plan-monthly', 12 if yearly else 1)
        return 'invoice %.2f' % paid
    if kind in ('charge.refunded', 'charge.dispute.created'):
        aid = _aid_for_customer(c, obj.get('customer')) or (obj.get('metadata') or {}).get('aid')
        amount = (obj.get('amount_refunded') or obj.get('amount') or 0) / 100.0
        if aid and amount:
            extras.record_refund(c, aid, amount)
            return 'refund %.2f' % amount
        return 'refund for unknown account'
    if kind == 'customer.subscription.deleted':
        aid = _aid_from(c, obj)
        if aid:
            _put(c, 'stripecancel:' + aid, {'at': dt.datetime.now(dt.timezone.utc).isoformat()})
        return 'subscription cancelled'
    return 'ignored'

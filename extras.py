"""Newer API endpoints live here so that server.py rarely needs to change.

server.py calls handle_get / handle_post for any /api path it does not know. Return a response
(the result of handler.respond) when the path is handled, or None to let server.py answer 404.
"""
import base64
import datetime as dt
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request


SERVER = None   # set by server.py at import: the module object that defines Handler, PLANS, is_admin...


def _server(handler):
    """The module that defines Handler. On Vercel the handler's __module__ can be the runtime wrapper, not 'server', so server.py registers itself."""
    if SERVER is not None:
        return SERVER
    return sys.modules[type(handler).__module__]


def _billing_map(c):
    out = {}
    for row in c.execute("SELECT key, results FROM serp_cache WHERE key LIKE ?", ('billing:%',)).fetchall():
        try:
            out[row['key'][8:]] = json.loads(row['results'])
        except Exception:
            pass
    return out


def _renews(since):
    try:
        d = dt.datetime.fromisoformat(since)
        try:
            return d.replace(year=d.year + 1).date().isoformat()
        except ValueError:   # Feb 29
            return d.replace(year=d.year + 1, day=28).date().isoformat()
    except Exception:
        return None


def effective_monthly(plan, billing):
    """What an account pays per month: the plan price, or one twelfth of the annual price."""
    if billing and billing.get('interval') == 'annual' and plan.get('annual_price'):
        return round(plan['annual_price'] / 12, 2)
    return float(plan.get('price', 0))


def admin_customers(handler, c):
    import datetime as dt
    srv = _server(handler)
    now = dt.datetime.now(dt.timezone.utc)
    month = now.strftime('%Y-%m')
    cutoff30 = (now - dt.timedelta(days=30)).isoformat()
    ledgers = {}
    for row in c.execute("SELECT key, results FROM serp_cache WHERE key LIKE ?", ('credits:%',)).fetchall():
        try:
            ledgers[row['key'].split(':', 1)[1]] = json.loads(row['results'])
        except ValueError:
            pass
    stats = {}
    for row in c.execute("SELECT account_id, COUNT(*) AS scans, COALESCE(SUM(credits),0) AS credits, "
                         "COALESCE(SUM(CASE WHEN mode='live' THEN cost ELSE 0 END),0) AS cost, MAX(created) AS last_scan "
                         "FROM scans GROUP BY account_id").fetchall():
        stats[row['account_id']] = row
    month_stats = {}
    for row in c.execute("SELECT account_id, COALESCE(SUM(credits),0) AS credits, "
                         "COALESCE(SUM(CASE WHEN mode='live' THEN cost ELSE 0 END),0) AS cost "
                         "FROM scans WHERE created LIKE ? GROUP BY account_id", (month + '%',)).fetchall():
        month_stats[row['account_id']] = row
    cap_pct = get_settings(c)['spend_cap_pct']
    billing = _billing_map(c)
    customers = []
    for acct in c.execute("SELECT id, email, name, plan FROM accounts WHERE email NOT LIKE 'viewas-%' ORDER BY email").fetchall():
        led = ledgers.get(acct['id'], {})
        st = stats.get(acct['id'])
        ms = month_stats.get(acct['id'])
        plan = srv.plan_def(acct['plan'])
        auto = led.get('auto') or {}
        is_admin = bool(srv.is_admin(acct['email']))
        bill = billing.get(acct['id'], {})
        annual = (not is_admin) and bill.get('interval') == 'annual'
        price = 0 if is_admin else effective_monthly(plan, bill)
        allowance = int(plan.get('credits', 0))
        used_month = int(ms['credits']) if ms else 0
        month_cost = round(float(ms['cost']), 4) if ms else 0.0
        month_packs = _month_packs(led)
        month_margin = round(price + month_packs - month_cost, 2)
        last_scan = st['last_scan'] if st else None
        customers.append({
            'id': acct['id'], 'name': acct['name'], 'email': acct['email'], 'plan': acct['plan'], 'plan_price': price, 'interval': 'annual' if annual else 'monthly', 'annual_price': plan.get('annual_price') if annual else None, 'renews': _renews(bill.get('since')) if annual else None,
            'admin': is_admin,
            'packs': int(led.get('packs', 0)), 'credits_bought': int(led.get('bought', 0)),
            'pack_revenue': round(float(led.get('spent', 0)), 2),
            'auto_refill': bool(auto.get('enabled')),
            'scans': int(st['scans']) if st else 0, 'credits_used': int(st['credits']) if st else 0,
            'provider_cost': round(float(st['cost']), 4) if st else 0.0,
            'last_scan': last_scan,
            'active': bool(last_scan and last_scan >= cutoff30),
            'used_month': used_month, 'allowance': allowance,
            'usage_pct': round(100 * used_month / allowance) if allowance else 0,
            'month_cost': month_cost, 'month_margin': month_margin,
            'negative': (not is_admin) and month_margin < 0,
            'cost_share_pct': round(100 * month_cost / (price + month_packs)) if (price + month_packs) > 0 else 0,
            'at_cap': (not is_admin) and (price + month_packs) > 0 and month_cost >= (price + month_packs) * cap_pct / 100,
        })
    customers.sort(key=lambda x: (x['pack_revenue'] + x['plan_price']), reverse=True)
    return customers


def admin_overview(handler, c):
    srv = _server(handler)
    customers = admin_customers(handler, c)
    paying = [x for x in customers if not x['admin']]
    by_plan = []
    for pid, plan in srv.PLANS.items():
        n = sum(1 for x in paying if x['plan'] == pid)
        mine = [x for x in paying if x['plan'] == pid]
        by_plan.append({'id': pid, 'name': plan['name'], 'price': plan['price'], 'count': n, 'annual_count': sum(1 for x in mine if x['interval'] == 'annual'),
                        'mrr': round(sum(x['plan_price'] for x in mine), 2)})
    mrr = round(sum(p['mrr'] for p in by_plan), 2)
    active = sum(1 for x in paying if x['active'])
    inactive = len(paying) - active
    pack_revenue = round(sum(x['pack_revenue'] for x in customers), 2)
    kpis = {
        'accounts': len(customers), 'paying_accounts': len(paying), 'active_30d': active, 'inactive_30d': inactive,
        'churn_risk_pct': round(100 * inactive / len(paying)) if paying else 0,
        'mrr': mrr, 'arpu': round(mrr / len(paying), 2) if paying else 0.0,
        'packs': sum(x['packs'] for x in customers), 'pack_revenue': pack_revenue,
        'credits_bought': sum(x['credits_bought'] for x in customers),
        'credits_used_month': sum(x['used_month'] for x in paying),
        'allowance_total': sum(x['allowance'] for x in paying),
        'provider_cost': round(sum(x['provider_cost'] for x in customers), 4),
        'month_cost': round(sum(x['month_cost'] for x in customers), 4),
        'negative_margin': sum(1 for x in customers if x['negative']),
    }
    import datetime as dt
    cutoff7 = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=7)).isoformat()
    row = c.execute("SELECT COUNT(*) AS n FROM scans WHERE created>=? AND status IN ('failed','partial','interrupted')", (cutoff7,)).fetchone()
    kpis['failed_scans_7d'] = int(row['n'])
    renewals = sorted(({'name': x['name'], 'email': x['email'], 'plan': x['plan'], 'annual_price': x['annual_price'], 'renews': x['renews']}
                       for x in paying if x['interval'] == 'annual' and x['renews']), key=lambda r: r['renews'])[:20]
    return {'kpis': kpis, 'plans': by_plan, 'customers': customers, 'renewals': renewals,
            'note': 'MRR and pack revenue are demo figures: no payment is taken until checkout is connected. Provider cost comes from live scans only. '
                    'Inactive means no scan in 30 days, a churn-risk signal rather than a cancellation. Monthly margin = plan price + this month\'s pack purchases - this month\'s provider cost.'}


def _scan_summary(row):
    """Counts for one scan row, read from its stored points."""
    try:
        points = json.loads(row['results'])
    except ValueError:
        points = []
    done = [p for p in points if p.get('status', 'complete') == 'complete']
    errors = [p for p in points if p.get('status') == 'error']
    kinds = {}
    for p in errors:
        k = p.get('error_kind') or 'error'
        kinds[k] = kinds.get(k, 0) + 1
    ranks = [p['rank'] for p in done if p.get('rank') is not None]
    return {
        'total': len(points), 'completed': len(done), 'failed': len(errors),
        'error_kinds': kinds, 'cached_points': sum(1 for p in done if p.get('cached')),
        'average': round(sum(ranks) / len(ranks), 1) if ranks else None,
    }


def admin_scans(handler, c):
    from urllib.parse import urlparse, parse_qs
    qs = parse_qs(urlparse(handler.path).query)
    one = lambda k: (qs.get(k) or [''])[0].strip()
    where, params = [], []
    if one('customer'):
        where.append('LOWER(a.email) LIKE ?'); params.append('%' + one('customer').lower() + '%')
    if one('status'):
        if one('status') == 'problem':
            where.append("s.status IN ('failed','partial','interrupted')")
        else:
            where.append('s.status=?'); params.append(one('status'))
    if one('platform'):
        where.append('s.platform=?'); params.append(one('platform'))
    if one('mode') in ('live', 'demo'):
        where.append('s.mode=?'); params.append(one('mode'))
    days = one('days')
    if days.isdigit() and 0 < int(days) <= 365:
        import datetime as dt
        where.append('s.created>=?'); params.append((dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=int(days))).isoformat())
    sql = ("SELECT s.id, s.created, s.keyword, s.size, s.credits, s.mode, s.status, s.platform, s.cost, s.results, "
           "b.name AS business_name, a.email AS account_email, a.name AS account_name "
           "FROM scans s JOIN businesses b ON b.id=s.business_id JOIN accounts a ON a.id=s.account_id "
           + ('WHERE ' + ' AND '.join(where) + ' ' if where else '') + "ORDER BY s.created DESC LIMIT 300")
    scans, totals = [], {'scans': 0, 'problem': 0, 'failed_points': 0, 'cached_points': 0, 'points': 0, 'credits': 0, 'cost': 0.0}
    for row in c.execute(sql, params).fetchall():
        info = _scan_summary(row)
        scans.append({'id': row['id'], 'created': row['created'], 'email': row['account_email'], 'name': row['account_name'],
                      'business': row['business_name'], 'keyword': row['keyword'], 'platform': row['platform'] or 'google_maps',
                      'mode': row['mode'], 'status': row['status'], 'size': row['size'], 'credits': row['credits'],
                      'cost': round(float(row['cost'] or 0), 4), **info})
        totals['scans'] += 1
        totals['problem'] += 1 if row['status'] in ('failed', 'partial', 'interrupted') else 0
        totals['failed_points'] += info['failed']
        totals['cached_points'] += info['cached_points']
        totals['points'] += info['total']
        totals['credits'] += int(row['credits'] or 0)
        totals['cost'] += float(row['cost'] or 0)
    totals['cost'] = round(totals['cost'], 4)
    return {'scans': scans, 'totals': totals, 'limit': 300}


def admin_scan_detail(handler, c, scan_id):
    srv = _server(handler)
    row = c.execute("SELECT s.*, b.name AS business_name, a.email AS account_email FROM scans s "
                    "JOIN businesses b ON b.id=s.business_id JOIN accounts a ON a.id=s.account_id WHERE s.id=?", (scan_id,)).fetchone()
    if not row:
        return None
    out = srv.public_scan(row, True, True)
    out['account_email'] = row['account_email']
    return out


# ---- guardrails: editable settings, per-account spend cap, floor price ----
SETTINGS_KEY = 'settings:guardrails'
DEFAULT_SETTINGS = {
    'min_margin_pct': 30,        # every credit must sell for at least provider cost + this margin
    'spend_cap_pct': 60,         # an account's provider cost may not exceed this share of what it pays this month
    'annual_min_margin_pct': 20, # same floor for annual plans (they pay 20% less per month)
    'low_searchapi_pct': 15,     # warn when SearchApi.io has less than this share of its monthly searches left
    'low_dataforseo_usd': 5,     # warn when the DataForSEO balance drops below this
    'enforce_floor': True,       # block scans on a platform whose credit price is below the floor
    'enforce_cap': True,         # pause an account's live scans when it reaches the spend cap
}
SETTING_LIMITS = {'min_margin_pct': (0, 90), 'annual_min_margin_pct': (0, 90), 'spend_cap_pct': (10, 95), 'low_searchapi_pct': (1, 90), 'low_dataforseo_usd': (0, 10000)}


def get_settings(c):
    try:
        row = c.execute('SELECT results FROM serp_cache WHERE key=?', (SETTINGS_KEY,)).fetchone()
        saved = json.loads(row['results']) if row else {}
    except Exception:
        saved = {}
    return {**DEFAULT_SETTINGS, **{k: v for k, v in saved.items() if k in DEFAULT_SETTINGS}}


def save_settings(c, data):
    new = {}
    for key, (lo, hi) in SETTING_LIMITS.items():
        if key in data:
            value = data[key]
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not lo <= value <= hi:
                raise ValueError('%s must be a number between %s and %s.' % (key.replace('_', ' '), lo, hi))
            new[key] = value
    for key in ('enforce_floor', 'enforce_cap'):
        if key in data:
            if not isinstance(data[key], bool):
                raise ValueError('%s must be on or off.' % key.replace('_', ' '))
            new[key] = data[key]
    merged = {**get_settings(c), **new}
    c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET created=excluded.created, results=excluded.results',
              (SETTINGS_KEY, time.time(), json.dumps(merged)))
    c.commit()
    _BAL['data'] = None   # thresholds changed: re-evaluate balances
    return merged


def _month():
    return dt.datetime.now(dt.timezone.utc).strftime('%Y-%m')


def _month_packs(ledger):
    by_month = ledger.get('by_month') or {}
    if by_month:
        return float(by_month.get(_month(), 0))
    return float(ledger.get('spent', 0)) if ledger.get('since') == _month() else 0.0


def check_scan_allowed(handler, c, account, platform, points):
    """Return an error message when a live scan must not run, else None. The owner is never blocked."""
    srv = _server(handler)
    if srv.is_admin(account['email']):
        return None
    st = get_settings(c)
    month = _month()
    status = platform_status(handler, c).get(platform) or {}
    if status.get('down'):
        return '%s is temporarily unavailable. New scans are paused and no credits were charged.' % srv.PLATFORMS[platform]['name']
    plan = srv.plan_def(account['plan'])
    rate = srv.CREDITS_PER_POINT.get(platform, 1)
    # Floor price: is the cheapest plan credit still above provider cost + margin on this platform?
    if st['enforce_floor']:
        row = c.execute("SELECT COALESCE(SUM(cost),0) AS cost, COALESCE(SUM(size*size),0) AS pts FROM scans WHERE mode='live' AND status='complete' AND platform=? AND created LIKE ?", (platform, month + '%')).fetchone()
        cost_pt = float(row['cost']) / int(row['pts']) if int(row['pts']) >= 100 and float(row['cost']) > 0 else DEFAULT_POINT_COST.get(platform, 0.002)
        cheapest = min(p['price'] / p['credits'] for p in srv.PLANS.values() if p.get('credits'))
        if cheapest < cost_pt / rate * (1 + st['min_margin_pct'] / 100):
            return 'This platform is temporarily unavailable while pricing is reviewed. No credits were charged.'
        cheapest_annual = min(p['annual_price'] / 12 / p['credits'] for p in srv.PLANS.values() if p.get('credits') and p.get('annual_price'))
        if cheapest_annual < cost_pt / rate * (1 + st['annual_min_margin_pct'] / 100):
            return 'This platform is temporarily unavailable while pricing is reviewed. No credits were charged.'
    # Per-account spend cap
    if st['enforce_cap']:
        led = {}
        try:
            r = c.execute('SELECT results FROM serp_cache WHERE key=?', ('credits:' + account['id'],)).fetchone()
            led = json.loads(r['results']) if r else {}
        except Exception:
            pass
        revenue = effective_monthly(plan, srv.billing_of(c, account['id'])) + _month_packs(led)
        row = c.execute("SELECT COALESCE(SUM(cost),0) AS cost FROM scans WHERE account_id=? AND mode='live' AND created LIKE ?", (account['id'], month + '%')).fetchone()
        est = points * DEFAULT_POINT_COST.get(platform, 0.002)
        if float(row['cost']) + est > revenue * st['spend_cap_pct'] / 100:
            return 'You have reached the live-scan usage limit for your plan this month. Buy a credit pack or upgrade your plan to keep scanning. No credits were charged.'
    return None


# ---- provider balances (cached for a minute so the Admin page cannot hammer the providers) ----
_BAL = {'at': 0.0, 'data': None}
LOW_SEARCHES_PCT = 15      # warn when SearchApi.io has under 15% of its monthly searches left
LOW_DATAFORSEO_USD = 5.0   # warn when the DataForSEO balance is under $5


def _get_json(url, headers):
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=8) as response:
        return json.load(response)


def provider_balances(settings=None):
    if _BAL['data'] is not None and time.time() - _BAL['at'] < 60:
        return _BAL['data']
    settings = settings or DEFAULT_SETTINGS
    LOW_DATAFORSEO_USD = float(settings['low_dataforseo_usd']); LOW_SEARCHES_PCT = float(settings['low_searchapi_pct'])
    out = []
    # DataForSEO: Google Maps, AI Mode, AI Overviews
    entry = {'name': 'DataForSEO', 'serves': 'Google Maps, AI Mode, AI Overviews', 'ok': False}
    if os.environ.get('DATAFORSEO_LOGIN') and os.environ.get('DATAFORSEO_PASSWORD'):
        try:
            token = base64.b64encode((os.environ['DATAFORSEO_LOGIN'] + ':' + os.environ['DATAFORSEO_PASSWORD']).encode()).decode()
            body = _get_json(os.environ.get('DATAFORSEO_ENDPOINT', 'https://api.dataforseo.com') + '/v3/appendix/user_data', {'Authorization': 'Basic ' + token})
            money = ((body.get('tasks') or [{}])[0].get('result') or [{}])[0].get('money') or {}
            balance = float(money.get('balance'))
            entry.update(ok=True, label='Balance $%.2f' % balance, remaining=round(balance, 2), low=balance < LOW_DATAFORSEO_USD,
                         detail='Warns below $%.0f. DataForSEO has no monthly allowance: it is prepaid credit.' % LOW_DATAFORSEO_USD)
        except Exception as e:
            entry['error'] = 'Could not read the balance (%s).' % type(e).__name__
    else:
        entry['error'] = 'Not connected.'
    out.append(entry)
    # SearchApi.io: Apple Maps (and AI Mode fallback)
    entry = {'name': 'SearchApi.io', 'serves': 'Apple Maps', 'ok': False}
    if os.environ.get('SEARCHAPI_API_KEY'):
        try:
            body = _get_json('https://www.searchapi.io/api/v1/me', {'Authorization': 'Bearer ' + os.environ['SEARCHAPI_API_KEY']})
            acct = body.get('account') or {}
            allowance = int(acct.get('monthly_allowance') or 0)
            left = int(acct.get('remaining_searches') if acct.get('remaining_searches') is not None else acct.get('remaining_credits') or 0)
            pct = round(100 * left / allowance) if allowance else None
            low = left <= 0 or (pct is not None and pct < LOW_SEARCHES_PCT)
            entry.update(ok=True, label='%s of %s searches left' % (format(left, ','), format(allowance, ',')), remaining=left, low=low,
                         detail='Warns below %d%% left.%s' % (LOW_SEARCHES_PCT, ' Used up for the month: Apple Maps scans will fail until the plan is upgraded.' if left <= 0 else ''))
        except Exception as e:
            entry['error'] = 'Could not read the balance (%s).' % type(e).__name__
    else:
        entry['error'] = 'Not connected.'
    out.append(entry)
    _BAL.update(at=time.time(), data=out)
    return out


# ---- cache savings (scan-level cache hits are counted as they happen) ----
def _stats_key():
    return 'stats:cache:' + dt.datetime.now(dt.timezone.utc).strftime('%Y-%m')


def record_cache_hit(c, platform, points, credits):
    """Called by server.py when a repeat scan is served from the 24h cache."""
    try:
        row = c.execute('SELECT results FROM serp_cache WHERE key=?', (_stats_key(),)).fetchone()
        st = json.loads(row['results']) if row else {}
        p = st.setdefault(platform, {'hits': 0, 'points': 0, 'credits': 0})
        p['hits'] += 1; p['points'] += int(points); p['credits'] += int(credits)
        c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET created=excluded.created, results=excluded.results',
                  (_stats_key(), time.time(), json.dumps(st)))
        c.commit()
    except Exception:
        pass   # statistics must never break a scan


DEFAULT_POINT_COST = {'google_maps': 0.002, 'apple_maps': 0.002, 'ai_mode': 0.004, 'ai_overviews': 0.004}


def admin_economics(handler, c):
    srv = _server(handler)
    st = get_settings(c)
    month = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m')
    plans = srv.PLANS
    per_credit = {pid: p['price'] / p['credits'] for pid, p in plans.items() if p.get('credits')}
    cheapest = min(per_credit.values()) if per_credit else 0.0
    # Month totals per platform from live scans of paying customers (the owner's own scans earn nothing).
    owner_ids = {r['id'] for r in c.execute('SELECT id, email FROM accounts').fetchall() if srv.is_admin(r['email'])}
    plats = {}
    failed_cost, failed_points, problem_scans = 0.0, 0, 0
    for row in c.execute("SELECT account_id, platform, status, credits, cost, results FROM scans WHERE created LIKE ? AND mode='live'", (month + '%',)).fetchall():
        plat = row['platform'] or 'google_maps'
        rec = plats.setdefault(plat, {'scans': 0, 'points': 0, 'ok_points': 0, 'cached_points': 0, 'credits': 0, 'cost': 0.0, 'paid_credits': 0})
        try:
            pts = json.loads(row['results'])
        except ValueError:
            pts = []
        done = [p for p in pts if p.get('status') == 'complete']
        rec['scans'] += 1; rec['points'] += len(pts); rec['ok_points'] += len(done)
        rec['cached_points'] += sum(1 for p in done if p.get('cached'))
        rec['credits'] += int(row['credits'] or 0); rec['cost'] += float(row['cost'] or 0)
        if row['account_id'] not in owner_ids:
            rec['paid_credits'] += int(row['credits'] or 0)
        if row['status'] in ('failed', 'partial', 'interrupted'):
            problem_scans += 1; failed_cost += float(row['cost'] or 0); failed_points += len(pts) - len(done)
    try:
        crow = c.execute('SELECT results FROM serp_cache WHERE key=?', (_stats_key(),)).fetchone()
        cache = json.loads(crow['results']) if crow else {}
    except ValueError:
        cache = {}
    rows, saved_cost, saved_credits, saved_hits = [], 0.0, 0, 0
    for plat, rate in srv.CREDITS_PER_POINT.items():
        rec = plats.get(plat, {'scans': 0, 'points': 0, 'ok_points': 0, 'cached_points': 0, 'credits': 0, 'cost': 0.0, 'paid_credits': 0})
        paid_pts = rec['ok_points'] - rec['cached_points']
        cost_pt = rec['cost'] / paid_pts if paid_pts > 0 and rec['cost'] > 0 else DEFAULT_POINT_COST.get(plat, 0.002)
        floor_credit = cost_pt / rate * (1 + st['min_margin_pct'] / 100)
        revenue = rec['paid_credits'] * cheapest
        ch = cache.get(plat, {})
        s_cost = ch.get('points', 0) * cost_pt + rec['cached_points'] * cost_pt
        saved_cost += s_cost; saved_credits += int(ch.get('credits', 0)); saved_hits += int(ch.get('hits', 0))
        rows.append({'platform': plat, 'name': srv.PLATFORMS[plat]['name'], 'credits_per_point': rate, 'scans': rec['scans'],
                     'points': rec['points'], 'credits_charged': rec['credits'], 'provider_cost': round(rec['cost'], 4),
                     'cost_per_point': round(cost_pt, 5), 'observed': paid_pts > 0 and rec['cost'] > 0,
                     'revenue_at_cheapest': round(revenue, 2), 'margin': round(revenue - rec['cost'], 2),
                     'floor_credit_price': round(floor_credit, 5), 'cheapest_credit_price': round(cheapest, 5),
                     'floor_ok': cheapest >= floor_credit,
                     'cache_hits': int(ch.get('hits', 0)), 'cached_points': rec['cached_points'], 'saved_cost': round(s_cost, 2)})
    by_plan = []
    for pid, p in plans.items():
        by_plan.append({'id': pid, 'name': p['name'], 'price': p['price'], 'credits': p['credits'],
                        'price_per_credit': round(p['price'] / p['credits'], 5),
                        'worst_case_cost': round(max((p['credits'] / r['credits_per_point']) * r['cost_per_point'] for r in rows if r['credits_per_point']) if rows else 0, 2)})
    for bp in by_plan:   # most expensive platform used for every credit, as a share of the price
        bp['worst_case_margin_pct'] = round(100 * (bp['price'] - bp['worst_case_cost']) / bp['price']) if bp['price'] else 0
        ap = plans[bp['id']].get('annual_price')
        if ap:
            monthly_eq = ap / 12
            bp['annual_price'] = ap
            bp['annual_per_credit'] = round(monthly_eq / bp['credits'], 5)
            bp['annual_margin_pct'] = round(100 * (monthly_eq - bp['worst_case_cost']) / monthly_eq)
            bp['annual_ok'] = bp['annual_margin_pct'] >= st['annual_min_margin_pct']
    return {'platforms': rows, 'plans': by_plan, 'min_margin_pct': st['min_margin_pct'], 'annual_min_margin_pct': st['annual_min_margin_pct'], 'settings': st,
            'unlimited': [r['email'] for r in c.execute('SELECT email FROM accounts').fetchall() if srv.is_admin(r['email'])],
            'cache': {'hits': saved_hits, 'credits_saved': saved_credits, 'cost_saved': round(saved_cost, 2)},
            'failed': {'scans': problem_scans, 'points': failed_points, 'cost': round(failed_cost, 4)},
            'providers': provider_balances(st),
            'note': 'Month to date, live scans only. Revenue is credits charged by paying customers at the cheapest plan price per credit, a conservative estimate. '
                    'Cost per point is what the provider actually billed this month, or the published price when there is not enough data yet. '
                    'Cache savings count repeat scans and points served without a provider call.'}


# ---- customer-facing: provider outages and nearness to the usage limit ----
PROVIDER_OF = {'apple_maps': 'SearchApi.io', 'google_maps': 'DataForSEO', 'ai_mode': 'DataForSEO', 'ai_overviews': 'DataForSEO'}


def platform_status(handler, c):
    """{platform: {'down': bool, 'reason': str}}. A platform is down when its provider reports no balance left,
    or when a recent scan on it was refused for balance or sign-in reasons and nothing has succeeded since."""
    srv = _server(handler)
    down = {}
    try:
        balances = {b['name']: b for b in provider_balances(get_settings(c))}
    except Exception:
        balances = {}
    cutoff = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(minutes=60)).isoformat()
    for plat, prov in PROVIDER_OF.items():
        b = balances.get(prov)
        if b and b.get('ok') and b.get('remaining') is not None and b['remaining'] <= (0.5 if prov == 'DataForSEO' else 0):
            down[plat] = {'down': True, 'reason': 'balance'}
            continue
        bad = c.execute("SELECT created FROM scans WHERE platform=? AND mode='live' AND created>? AND (results LIKE ? OR results LIKE ?) ORDER BY created DESC LIMIT 1",
                        (plat, cutoff, '%"error_kind": "balance"%', '%"error_kind": "auth"%')).fetchone()
        if bad:
            ok = c.execute("SELECT 1 AS x FROM scans WHERE platform=? AND mode='live' AND status='complete' AND created>? LIMIT 1", (plat, bad['created'])).fetchone()
            if not ok:
                down[plat] = {'down': True, 'reason': 'refused'}
                continue
        down[plat] = {'down': False, 'reason': ''}
    return {p: {**v, 'name': srv.PLATFORMS[p]['name']} for p, v in down.items()}


def usage_limit(handler, c, account):
    """How close this account is to its monthly live-scan usage limit (the spend cap), as a percentage of the limit."""
    srv = _server(handler)
    if srv.is_admin(account['email']):
        return {'applies': False}
    st = get_settings(c)
    plan = srv.plan_def(account['plan'])
    try:
        r = c.execute('SELECT results FROM serp_cache WHERE key=?', ('credits:' + account['id'],)).fetchone()
        led = json.loads(r['results']) if r else {}
    except Exception:
        led = {}
    revenue = effective_monthly(plan, srv.billing_of(c, account['id'])) + _month_packs(led)
    row = c.execute("SELECT COALESCE(SUM(cost),0) AS cost FROM scans WHERE account_id=? AND mode='live' AND created LIKE ?", (account['id'], _month() + '%')).fetchone()
    limit = revenue * st['spend_cap_pct'] / 100
    pct = round(100 * float(row['cost']) / limit) if limit > 0 else 0
    return {'applies': bool(st['enforce_cap']), 'pct': pct, 'near': pct >= 80, 'at_limit': pct >= 100}


def handle_get(handler, c, account, path):
    if path.startswith('/api/agency/'):
        import agency
        return agency.handle_get(handler, c, account, path)
    if path == '/api/ranktrack':
        import ranktrack
        return ranktrack.overview(handler, c, account, path)
    if path == '/api/platform-status':
        return handler.respond({'platforms': platform_status(handler, c), 'admin': bool(_server(handler).is_admin(account['email']))})
    if path == '/api/usage-limit':
        return handler.respond(usage_limit(handler, c, account))
    if path in ('/api/admin/golive', '/api/admin/free-scan'):
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        import golive
        return handler.respond(golive.state(handler, c))
    if path == '/api/admin/llm-live':
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        _server(handler).sync_platform_flags(c, True)
        return handler.respond({p: bool(_server(handler).PLATFORMS[p]['live']) for p in _server(handler).LLM_PLATFORMS})
    if path == '/api/admin/llm-test':
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        from urllib.parse import urlparse, parse_qs
        q = parse_qs(urlparse(handler.path).query)
        try:
            if q.get('locations'):
                return handler.respond(llm_test_locations((q.get('q') or [''])[0]))
            r = llm_test_collect(handler, c, re.sub(r'[^0-9a-f]', '', (q.get('id') or [''])[0])[:12])
            return handler.respond(r, 404 if r.get('error') else 200)
        except ValueError as e:
            return handler.respond({'error': str(e)}, 502)
    if path in ('/api/admin/view-as/targets', '/api/admin/view-as/log'):
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        return handler.respond(view_as_targets(handler, c) if path.endswith('targets') else view_as_log(c))
    if path == '/api/plan-matrix':
        return handler.respond(plan_matrix(_server(handler)))
    if path == '/api/affiliate':
        return handler.respond(affiliate_me(handler, c, account))
    if path == '/api/affiliate/statement':
        return affiliate_statement(handler, c, account)
    if path == '/api/admin/affiliates':
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        return handler.respond(admin_affiliates(handler, c))
    if path == '/api/admin/customers':
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        return handler.respond({'customers': admin_customers(handler, c)})
    if path == '/api/admin/scans' or path.startswith('/api/admin/scans/'):
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        if path == '/api/admin/scans':
            return handler.respond(admin_scans(handler, c))
        detail = admin_scan_detail(handler, c, path.rsplit('/', 1)[-1])
        return handler.respond(detail) if detail else handler.respond({'error': 'Scan not found.'}, 404)
    if path == '/api/admin/providers':
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        return handler.respond({'providers': provider_balances(get_settings(c))})
    if path == '/api/admin/economics':
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        return handler.respond(admin_economics(handler, c))
    if path == '/api/admin/overview':
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        return handler.respond(admin_overview(handler, c))
    return None


def retry_failed_points(handler, c, account, aid, sid):
    srv = _server(handler)
    row = c.execute('SELECT * FROM scans WHERE id=? AND account_id=?', (sid, aid)).fetchone()
    if not row:
        return handler.respond({'error': 'Scan not found.'}, 404)
    if row['mode'] != 'live':
        return handler.respond({'error': 'Only live scans have lookups to retry.'}, 400)
    if row['status'] == 'running':
        return handler.respond({'error': 'This scan is still running.'}, 400)
    points = json.loads(row['results'])
    bad = [p for p in points if p.get('status') == 'error']
    if not bad:
        return handler.respond({'error': 'This scan has no failed points to retry.'}, 400)
    platform = row['platform'] or 'google_maps'
    units = srv.scan_units(platform, row['size'])
    need = round(units * len(bad) / len(points))
    if not srv.is_admin(account['email']):
        month = _month()
        used = c.execute('SELECT COALESCE(SUM(credits),0) FROM scans WHERE account_id=? AND created LIKE ?', (aid, month + '%')).fetchone()[0]
        left = srv.credit_status(c, account, used)['left']
        if need > left:
            return handler.respond({'error': 'Retrying %d failed points needs %s credits and you have %s left. Buy more credits first.' % (len(bad), format(need, ','), format(left, ','))}, 403)
        blocked = check_scan_allowed(handler, c, account, platform, len(bad))
        if blocked:
            return handler.respond({'error': blocked}, 402)
    running = c.execute("SELECT COUNT(*) FROM scans WHERE status='running' AND created>?", (srv.running_cutoff(),)).fetchone()[0]
    if running >= 2:
        return handler.respond({'error': 'Two scans are already running. Try again when one finishes.'}, 429)
    for p in bad:
        for key in ('error', 'error_kind', 'detail'):
            p.pop(key, None)
        p.update({'status': 'pending', 'rank': None, 'competitors': []})
    c.execute("UPDATE scans SET results=?, status='running', lease_token=NULL, lease_until=0 WHERE id=?", (json.dumps(points), sid))
    c.commit()
    srv.start_background(sid)
    return handler.respond({'id': sid, 'retrying': len(bad), 'credits': need}, 200)


def handle_post(handler, c, account, aid, path, data):
    if path.startswith('/api/agency/'):
        import agency
        return agency.handle_post(handler, c, account, aid, path, data)
    if path in ('/api/ranktrack/save', '/api/ranktrack/run'):
        import ranktrack
        try:
            return (ranktrack.save if path.endswith('save') else ranktrack.run_now)(handler, c, account, data or {})
        except ValueError as ex:
            return handler.respond({'error': str(ex)}, 400)
    m = re.match(r'^/api/scans/([0-9a-f]{32})/retry$', path)
    if m:
        return retry_failed_points(handler, c, account, aid, m.group(1))
    if path in ('/api/admin/golive', '/api/admin/free-scan'):
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        import golive, freescan
        try:
            if path == '/api/admin/free-scan':
                freescan.set_config(c, data or {})
                return handler.respond(golive.state(handler, c))
            return handler.respond(golive.tick(handler, c, data))
        except ValueError as ex:
            return handler.respond({'error': str(ex)}, 400)
    if path == '/api/admin/llm-live':
        srv = _server(handler)
        if not srv.is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        plat = (data or {}).get('platform')
        if plat not in srv.LLM_PLATFORMS:
            return handler.respond({'error': 'Unknown platform.'}, 400)
        on = bool((data or {}).get('live'))
        c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET created=excluded.created, results=excluded.results', ('platformlive:' + plat, time.time(), '1' if on else '0'))
        c.commit()
        srv.sync_platform_flags(c, True)
        return handler.respond({p: bool(srv.PLATFORMS[p]['live']) for p in srv.LLM_PLATFORMS})
    if path == '/api/admin/llm-test/start':
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        return llm_test_start(handler, c, account, data)
    if path == '/api/admin/view-as/start':
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        return view_as_start(handler, c, account, data)
    if path == '/api/affiliate/apply':
        return affiliate_apply(handler, c, account, aid, data)
    if path == '/api/admin/affiliates/payout':
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        return admin_affiliate_payout(handler, c, data)
    if path == '/api/admin/affiliates/status':
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        return admin_affiliate_status(handler, c, data)
    if path == '/api/admin/settings':
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        try:
            return handler.respond({'settings': save_settings(c, data)})
        except ValueError as e:
            return handler.respond({'error': str(e)}, 400)
    return None


# ---------------------------------------------------------------- Affiliate program (stage 1: links, tracking, apply, admin)
import hashlib
import secrets as _secrets

REF_COOKIE = 'gl_ref'
REF_DAYS = 60
_EMAIL_RE = re.compile(r'^[^@\s,;<>"]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$')


def _ensure_affiliate_tables(c):
    c.execute('''CREATE TABLE IF NOT EXISTS affiliates (id TEXT PRIMARY KEY, account_id TEXT NOT NULL UNIQUE, code TEXT NOT NULL UNIQUE,
        payout_email TEXT NOT NULL, status TEXT NOT NULL, created TEXT NOT NULL, ip_hash TEXT NOT NULL DEFAULT '')''')
    c.execute('''CREATE TABLE IF NOT EXISTS affiliate_clicks (id TEXT PRIMARY KEY, code TEXT NOT NULL, created TEXT NOT NULL, ip_hash TEXT NOT NULL)''')
    c.execute('''CREATE TABLE IF NOT EXISTS referrals (account_id TEXT PRIMARY KEY, affiliate_id TEXT NOT NULL, created TEXT NOT NULL,
        status TEXT NOT NULL, flag TEXT NOT NULL DEFAULT '')''')
    c.execute('''CREATE TABLE IF NOT EXISTS payments (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, created TEXT NOT NULL, amount REAL NOT NULL, kind TEXT NOT NULL, months INTEGER NOT NULL DEFAULT 1)''')
    c.execute('''CREATE TABLE IF NOT EXISTS affiliate_payouts (id TEXT PRIMARY KEY, affiliate_id TEXT NOT NULL, created TEXT NOT NULL, through_month TEXT NOT NULL, amount REAL NOT NULL)''')


def _now():
    return dt.datetime.now(dt.timezone.utc).isoformat()


def _ip_hash(handler):
    ip = (handler.headers.get('X-Forwarded-For') or '').split(',')[0].strip() or handler.client_address[0]
    salt = os.environ.get('DATABASE_URL', 'gridlocal')[-12:]
    return hashlib.sha256((salt + '|' + ip).encode()).hexdigest()[:24]


def _cookie_value(handler, name):
    for part in handler.headers.get('Cookie', '').split(';'):
        k, _, v = part.strip().partition('=')
        if k == name:
            return v
    return ''


def _valid_code(code):
    return bool(re.fullmatch(r'[a-z0-9]{6,12}', code or ''))


def referral_redirect(handler, c, path):
    """GET /r/<code>: log the click, set a 60-day cookie, send the visitor to the app. Returns True when handled."""
    m = re.fullmatch(r'/r/([A-Za-z0-9]{1,16})', path)
    if not m:
        return False
    code = m.group(1).lower()
    try:
        _ensure_affiliate_tables(c)
        row = c.execute('SELECT status FROM affiliates WHERE code=?', (code,)).fetchone()
        if row and row['status'] != 'suspended':
            c.execute('INSERT INTO affiliate_clicks(id,code,created,ip_hash) VALUES (?,?,?,?)', (_secrets.token_hex(8), code, _now(), _ip_hash(handler)))
            c.commit()
            secure = '; Secure' if handler.headers.get('X-Forwarded-Proto') == 'https' else ''
            cookie = f'{REF_COOKIE}={code}; Max-Age={REF_DAYS * 86400}; Path=/; SameSite=Lax{secure}'
        else:
            cookie = None
    except Exception:
        cookie = None
    handler.send_response(302)
    handler.send_header('Location', '/')
    handler.send_header('Cache-Control', 'no-store')
    if cookie:
        handler.send_header('Set-Cookie', cookie)
    handler.send_header('Content-Length', '0')
    handler.end_headers()
    return True


def attribute_signup(handler, c, aid, email, typed=''):
    """Called after a NEW account is created. Never raises and never blocks sign-up."""
    try:
        typed = str(typed or '').strip().lower()
        code = typed if _valid_code(typed) else _cookie_value(handler, REF_COOKIE).lower()
        if not _valid_code(code) or email.lower().endswith('@example.test'):
            return
        _ensure_affiliate_tables(c)
        aff = c.execute('SELECT a.*, acc.email AS acc_email FROM affiliates a JOIN accounts acc ON acc.id=a.account_id WHERE a.code=?', (code,)).fetchone()
        if not aff or aff['status'] == 'suspended':
            return
        flag = ''
        em = email.lower()
        if aff['account_id'] == aid or em == (aff['acc_email'] or '').lower() or em == (aff['payout_email'] or '').lower():
            flag = 'self-referral (same email)'
        elif aff['ip_hash'] and aff['ip_hash'] == _ip_hash(handler):
            flag = 'same network as affiliate'
        c.execute('INSERT INTO referrals(account_id,affiliate_id,created,status,flag) VALUES (?,?,?,?,?)',
                  (aid, aff['id'], _now(), 'flagged' if flag else 'active', flag))
    except Exception:
        pass


# ---- commissions, statements, payouts and the referred-customer bonus (all on DEMO payments until checkout is live) ----
COMMISSION_PCT = 25
COMMISSION_MONTHS = 12
PAYOUT_MIN = 50.0
HOLD_DAYS = 30
BONUS_CREDITS = 500
BONUS_DAYS = 30


def _month_add(m, n):
    y, mo = int(m[:4]), int(m[5:7])
    t = y * 12 + mo - 1 + n
    return '%04d-%02d' % (t // 12, t % 12 + 1)


def record_payment(c, aid, amount, kind, months=1):
    """Log a (demo) collected payment. A referred customer's first payment grants the one-time signup bonus. Never raises."""
    try:
        if not amount or amount <= 0:
            return
        _ensure_affiliate_tables(c)
        acct = c.execute('SELECT email FROM accounts WHERE id=?', (aid,)).fetchone()
        if not acct or acct['email'].endswith('@example.test') or (SERVER is not None and SERVER.is_admin(acct['email'])):
            return
        c.execute('INSERT INTO payments(id,account_id,created,amount,kind,months) VALUES (?,?,?,?,?,?)',
                  (_secrets.token_hex(8), aid, _now(), round(float(amount), 2), kind, int(months)))
        ref = c.execute("SELECT r.status, a.status AS astatus FROM referrals r JOIN affiliates a ON a.id=r.affiliate_id WHERE r.account_id=?", (aid,)).fetchone()
        if ref and ref['status'] == 'active' and ref['astatus'] != 'suspended':
            _grant_bonus(c, aid)
    except Exception:
        pass


def record_refund(c, aid, amount):
    """A refund or dispute reduces the customer's revenue for commission purposes (negative payment, this month). Never raises."""
    try:
        _ensure_affiliate_tables(c)
        c.execute('INSERT INTO payments(id,account_id,created,amount,kind,months) VALUES (?,?,?,?,?,?)',
                  (_secrets.token_hex(8), aid, _now(), -round(float(amount), 2), 'refund', 1))
    except Exception:
        pass


def _grant_bonus(c, aid):
    key = 'refbonus:' + aid
    if c.execute('SELECT 1 FROM serp_cache WHERE key=?', (key,)).fetchone():
        return
    now = dt.datetime.now(dt.timezone.utc)
    ledger = SERVER.credit_ledger(c, aid)
    ledger['bonus'] = {'credits': BONUS_CREDITS, 'granted': now.isoformat(), 'expires': (now + dt.timedelta(days=BONUS_DAYS)).isoformat()}
    SERVER.save_ledger(c, aid, ledger)
    c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?)', (key, time.time(), json.dumps({'credits': BONUS_CREDITS, 'at': now.isoformat()})))


def _commission_rows(c, aff_id):
    """One row per referred customer per month, limited to each customer's first 12 months. Annual payments count a twelfth a month."""
    _ensure_affiliate_tables(c)
    now = dt.datetime.now(dt.timezone.utc)
    now_m = now.strftime('%Y-%m')
    paid_through = c.execute('SELECT MAX(through_month) AS m FROM affiliate_payouts WHERE affiliate_id=?', (aff_id,)).fetchone()['m'] or ''
    out = []
    for ref in c.execute("SELECT account_id FROM referrals WHERE affiliate_id=? AND status='active'", (aff_id,)).fetchall():
        pays = c.execute('SELECT created, amount, months FROM payments WHERE account_id=? ORDER BY created', (ref['account_id'],)).fetchall()
        if not pays:
            continue
        acct = c.execute('SELECT email FROM accounts WHERE id=?', (ref['account_id'],)).fetchone()
        name, _, dom = (acct['email'] if acct else '?@?').partition('@')
        first = pays[0]['created'][:7]
        rev = {}
        for p in pays:
            for i in range(int(p['months'])):
                m = _month_add(p['created'][:7], i)
                if m > now_m:
                    break
                rev[m] = rev.get(m, 0.0) + float(p['amount']) / int(p['months'])
        for m, r in sorted(rev.items()):
            if m >= _month_add(first, COMMISSION_MONTHS):
                continue
            cost = float(c.execute("SELECT COALESCE(SUM(cost),0) AS x FROM scans WHERE account_id=? AND mode='live' AND created LIKE ?", (ref['account_id'], m + '%')).fetchone()['x'])
            gp = max(0.0, r - cost)
            ready = (dt.datetime.fromisoformat(_month_add(m, 1) + '-01T00:00:00+00:00') + dt.timedelta(days=HOLD_DAYS)) <= now
            status = 'paid' if m <= paid_through else ('approved' if ready else 'pending')
            out.append({'month': m, 'account_id': ref['account_id'], 'customer': name[:1] + '***@' + dom, 'revenue': round(r, 2), 'provider_cost': round(cost, 4),
                        'gross_profit': round(gp, 2), 'commission': round(gp * COMMISSION_PCT / 100, 2), 'status': status})
    return out


def affiliate_money(c, aff_id):
    rows = _commission_rows(c, aff_id)
    paid_total = float(c.execute('SELECT COALESCE(SUM(amount),0) AS x FROM affiliate_payouts WHERE affiliate_id=?', (aff_id,)).fetchone()['x'])
    s = lambda st: round(sum(r['commission'] for r in rows if r['status'] == st), 2)
    return {'paying': len({r['account_id'] for r in rows}), 'earned': round(sum(r['commission'] for r in rows), 2), 'pending': s('pending'),
            'owed': s('approved'), 'paid': round(paid_total, 2), 'payout_min': PAYOUT_MIN}, rows


def affiliate_statement(handler, c, account):
    from urllib.parse import urlparse, parse_qs
    aff = c.execute('SELECT * FROM affiliates WHERE account_id=?', (account['id'],)).fetchone()
    if not aff:
        return handler.respond({'error': 'Join the affiliate program first.'}, 404)
    summary, rows = affiliate_money(c, aff['id'])
    months = sorted({r['month'] for r in rows}, reverse=True)
    want = (parse_qs(urlparse(handler.path).query).get('month') or [''])[0] or (months[0] if months else _month())
    mine = [{k: v for k, v in r.items() if k != 'account_id'} for r in rows if r['month'] == want]
    return handler.respond({'month': want, 'months': months, 'rows': mine, 'total': round(sum(r['commission'] for r in mine), 2),
                            'demo': True, 'note': 'Demo figures: commissions are based on demo purchases until checkout is live, and nothing is paid out yet. '
                                                  'Commission is 25% of gross profit (revenue minus the provider cost of the customer\'s scans) for a customer\'s first 12 months, approved 30 days after month end.'})


def admin_affiliate_payout(handler, c, data):
    _ensure_affiliate_tables(c)
    aff_id = str((data or {}).get('id', ''))
    if not c.execute('SELECT 1 FROM affiliates WHERE id=?', (aff_id,)).fetchone():
        return handler.respond({'error': 'Affiliate not found.'}, 404)
    summary, rows = affiliate_money(c, aff_id)
    due = [r for r in rows if r['status'] == 'approved']
    if summary['owed'] < PAYOUT_MIN:
        return handler.respond({'error': 'Nothing to pay yet: approved commission is $%.2f and the minimum payout is $%.0f.' % (summary['owed'], PAYOUT_MIN)}, 400)
    through = max(r['month'] for r in due)
    c.execute('INSERT INTO affiliate_payouts(id,affiliate_id,created,through_month,amount) VALUES (?,?,?,?,?)', (_secrets.token_hex(8), aff_id, _now(), through, summary['owed']))
    c.commit()
    return handler.respond({'ok': True, 'paid': summary['owed'], 'through': through})


def _aff_stats(c, aff_id, code):
    clicks = c.execute('SELECT COUNT(*) AS n FROM affiliate_clicks WHERE code=?', (code,)).fetchone()['n']
    signups = c.execute("SELECT COUNT(*) AS n FROM referrals WHERE affiliate_id=? AND status='active'", (aff_id,)).fetchone()['n']
    flagged = c.execute("SELECT COUNT(*) AS n FROM referrals WHERE affiliate_id=? AND status='flagged'", (aff_id,)).fetchone()['n']
    m, _rows = affiliate_money(c, aff_id)
    return {'clicks': clicks, 'signups': signups, 'flagged': flagged, 'paying': m['paying'], 'pending_earnings': m['pending'], 'earned': m['earned'],
            'owed': m['owed'], 'paid': m['paid'], 'payout_min': m['payout_min'],
            'payout_note': 'Demo figures from demo purchases. Commission is approved 30 days after each month ends, and paid once approved commission reaches $%.0f.' % PAYOUT_MIN}


def affiliate_me(handler, c, account):
    _ensure_affiliate_tables(c)
    aff = c.execute('SELECT * FROM affiliates WHERE account_id=?', (account['id'],)).fetchone()
    base = (handler.headers.get('X-Forwarded-Proto') or 'https') + '://' + (handler.headers.get('Host') or 'localhost')
    if not aff:
        return {'affiliate': None}
    refs = []
    for r in c.execute("SELECT r.created, r.status, acc.email, acc.plan FROM referrals r JOIN accounts acc ON acc.id=r.account_id WHERE r.affiliate_id=? ORDER BY r.created DESC LIMIT 50", (aff['id'],)).fetchall():
        name, _, dom = r['email'].partition('@')
        refs.append({'when': r['created'][:10], 'who': (name[:1] + '***@' + dom), 'status': 'counted' if r['status'] == 'active' else 'not counted', 'plan': 'free signup'})
    return {'affiliate': {'code': aff['code'], 'referrals': refs, 'status': aff['status'], 'payout_email': aff['payout_email'], 'created': aff['created'],
                          'link': f"{base}/r/{aff['code']}", **_aff_stats(c, aff['id'], aff['code'])}}


def affiliate_apply(handler, c, account, aid, data):
    _ensure_affiliate_tables(c)
    email = str((data or {}).get('payout_email', '')).strip()
    if not _EMAIL_RE.match(email) or len(email) > 254:
        return handler.respond({'error': 'Enter a valid payout email address.'}, 400)
    if not (data or {}).get('agree'):
        return handler.respond({'error': 'Please accept the affiliate terms.'}, 400)
    aff = c.execute('SELECT * FROM affiliates WHERE account_id=?', (aid,)).fetchone()
    if aff:
        c.execute('UPDATE affiliates SET payout_email=? WHERE account_id=?', (email, aid))
    else:
        code = ''
        for _ in range(10):
            code = _secrets.token_hex(4)
            if not c.execute('SELECT 1 FROM affiliates WHERE code=?', (code,)).fetchone():
                break
        status = 'approved' if _server(handler).is_admin(account['email']) else 'pending'
        c.execute('INSERT INTO affiliates(id,account_id,code,payout_email,status,created,ip_hash) VALUES (?,?,?,?,?,?,?)',
                  (_secrets.token_hex(8), aid, code, email, status, _now(), _ip_hash(handler)))
    c.commit()
    return handler.respond(affiliate_me(handler, c, account))


def admin_affiliates(handler, c):
    _ensure_affiliate_tables(c)
    rows = []
    for a in c.execute('SELECT a.*, acc.email AS acc_email, acc.name AS acc_name FROM affiliates a JOIN accounts acc ON acc.id=a.account_id ORDER BY a.created DESC').fetchall():
        s = _aff_stats(c, a['id'], a['code'])
        rows.append({'id': a['id'], 'name': a['acc_name'], 'email': a['acc_email'], 'payout_email': a['payout_email'], 'code': a['code'],
                     'status': a['status'], 'created': a['created'], **s})
    flags = [dict(r) for r in c.execute("SELECT r.account_id, r.created, r.flag, a.code FROM referrals r JOIN affiliates a ON a.id=r.affiliate_id WHERE r.status='flagged' ORDER BY r.created DESC LIMIT 100").fetchall()]
    return {'affiliates': rows, 'flags': flags}


def admin_affiliate_status(handler, c, data):
    _ensure_affiliate_tables(c)
    aid = str((data or {}).get('id', ''))
    status = (data or {}).get('status')
    if status not in ('approved', 'suspended', 'pending'):
        return handler.respond({'error': 'Unknown status.'}, 400)
    if not c.execute('SELECT 1 FROM affiliates WHERE id=?', (aid,)).fetchone():
        return handler.respond({'error': 'Affiliate not found.'}, 404)
    c.execute('UPDATE affiliates SET status=? WHERE id=?', (status, aid))
    c.commit()
    return handler.respond({'ok': True})


# ---------------------------------------------------------------- Admin "View as" (read-only plan and customer previews)
SAMPLE_PREFIX = 'viewas-'
USAGE_LEVELS = {'fresh': 0.0, 'warn': 0.85, 'out': 1.0}


def _sample_account(handler, c, plan, usage):
    srv = _server(handler)
    email = f'{SAMPLE_PREFIX}{plan}@example.test'
    acct = c.execute('SELECT * FROM accounts WHERE email=?', (email,)).fetchone()
    if not acct:
        aid = hashlib.sha256(email.encode()).hexdigest()[:32]
        c.execute('INSERT INTO accounts(id,email,password,name) VALUES (?,?,?,?)', (aid, email, 'google:' + _secrets.token_hex(32), f'Sample {srv.PLANS[plan]["name"]} customer'))
        handler.seed_workspace(c, aid)
        acct = c.execute('SELECT * FROM accounts WHERE email=?', (email,)).fetchone()
    aid = acct['id']
    if acct['plan'] != plan:
        c.execute('UPDATE accounts SET plan=? WHERE id=?', (plan, aid))
    # Sample usage is a single filler scan in the sample account, sized to the chosen level.
    fid = hashlib.sha256(('fill' + aid).encode()).hexdigest()[:32]
    want = int(srv.PLANS[plan]['credits'] * USAGE_LEVELS[usage])
    row = c.execute('SELECT credits, created FROM scans WHERE id=?', (fid,)).fetchone()
    month = _month()
    if want and not row:
        b = c.execute('SELECT * FROM businesses WHERE account_id=? ORDER BY rowid LIMIT 1', (aid,)).fetchone()
        c.execute('INSERT INTO scans(id,account_id,business_id,created,keyword,size,spacing,credits,mode,results,center_lat,center_lng,campaign_id,platform) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                  (fid, aid, b['id'], _now(), 'sample usage', 7, 0.6, want, 'demo', '[]', b['lat'], b['lng'], None, 'google_maps'))
    elif want and row:
        c.execute('UPDATE scans SET credits=?, created=? WHERE id=?', (want, _now(), fid))
    elif row:
        c.execute('DELETE FROM scans WHERE id=?', (fid,))
    c.commit()
    return c.execute('SELECT * FROM accounts WHERE id=?', (aid,)).fetchone()


def resolve_view_as(handler, c, header):
    """Returns (account_row, label) for an X-View-As header, or (None, None). Caller must have checked the viewer is an admin."""
    srv = _server(handler)
    parts = (header or '').split(':')
    if parts[0] == 'plan' and len(parts) >= 2 and parts[1] in srv.PLANS:
        usage = parts[2] if len(parts) > 2 and parts[2] in USAGE_LEVELS else 'fresh'
        label = f'{srv.PLANS[parts[1]]["name"]} plan (sample data' + ('' if usage == 'fresh' else ', 85% of credits used' if usage == 'warn' else ', credits used up') + ')'
        return _sample_account(handler, c, parts[1], usage), label
    if parts[0] == 'customer' and len(parts) == 2 and re.fullmatch(r'[0-9a-f]{32}', parts[1]):
        acct = c.execute('SELECT * FROM accounts WHERE id=?', (parts[1],)).fetchone()
        if acct and not srv.is_admin(acct['email']) and not acct['email'].startswith(SAMPLE_PREFIX):
            return acct, f'{acct["name"]} ({acct["email"]})'
    return None, None


# Features that only the Agency plan gets. status is 'live' once built, else 'coming_soon'. Flip a status here when a feature ships:
# the Plans page, the locked-feature panel inside Starter/Growth accounts and Admin all read it through plan_matrix().
AGENCY_ONLY = [
    ('Team seats and roles', 'Invite teammates with their own logins and roles.', 'coming_soon'),
    ('White-label reports', 'Your logo and colors on shareable client report links that clients open without signing in, with a Save as PDF button. Emailed reports are coming soon.', 'live'),
    ('Scheduled recurring scans', 'Daily, weekly or monthly scans run for you, with trend lines. Pauses itself if credits run out.', 'live'),
    ('Competitor X-ray', 'Click any grid spot and see why the top three beat you there: reviews, rating, category, photos and website page, with fixes in plain English.', 'live'),
    ('Revenue-lost meter', 'Turn grid coverage into missed enquiries and dollars a month for each client, shown on their report.', 'live'),
    ('Radius-expansion action plan', 'Weak outer-ring spots become a prioritised checklist by suburb and postal code.', 'live'),
    ('Homes-reached density', 'See how many people and homes you reach in the top 3, the densest areas you are missing, and a better place to centre your grid.', 'live'),
    ('Review-velocity monitor', 'Track review gains for you and your rivals between scans and flag unnaturally fast spikes.', 'live'),
    ('Prospecting map', 'Find weak or unclaimed listings for any trade around a saved location, with pitch points, a CSV export and a one-page Prospect Audit. Uses 2 credits per search.', 'live'),
    ('NAP consistency check', 'Compare a business\'s Google phone, address and hours with its website pages and schema, and flag mismatches. Free.', 'live'),
    ('Competitor tracking', 'See which competitors show up around your clients and whether they are gaining or losing ground between scans.', 'live'),
    ('Client read-only portal', 'Give each client a login to see only their own rankings.', 'coming_soon'),
    ('Bulk CSV setup', 'Import many locations and keywords at once.', 'coming_soon'),
    ('Profile audit and review monitoring', 'Google Business Profile checks, review alerts and AI reply drafts.', 'coming_soon'),
    ('API access', 'Pull your rankings into your own tools.', 'coming_soon'),
    ('White-label domain add-on', 'Serve reports from your own domain (about $10 a month, Agency only).', 'coming_soon'),
]


def plan_matrix(srv):
    """Single definition of what each plan includes. Admin, View as and the customer Plans page all read this."""
    rates = getattr(srv, 'CREDITS_PER_POINT', {})
    matrix = {'rows': [
        {'label': 'Monthly price (USD)', 'values': {k: f"${v['price']:.2f} USD" for k, v in srv.PLANS.items()}},
        {'label': 'Annual price (USD)', 'values': {k: f"${v['annual_price']:.2f} USD a year (${v['annual_monthly']:.2f} a month, save ${v['annual_saving']:.2f})" for k, v in srv.PLANS.items()}},
        {'label': 'Monthly credits', 'values': {k: f"{v['credits']:,}" for k, v in srv.PLANS.items()}},
        {'label': 'Tracked locations', 'values': {k: str(v['locations']) for k, v in srv.PLANS.items()}},
        {'label': 'Map scan points', 'values': {k: f"{v['credits'] // rates.get('google_maps', 1):,} points ({rates.get('google_maps', 1)} credits per point)" for k, v in srv.PLANS.items()}},
        {'label': 'AI scan points', 'values': {k: f"{v['credits'] // max(1, rates.get('ai_mode', 2)):,} points ({rates.get('ai_mode', 2)} credits per point)" for k, v in srv.PLANS.items()}},
        {'label': 'Platforms', 'values': {k: ', '.join(p['name'] for p in srv.PLATFORMS.values()) for k in srv.PLANS}},
        {'label': 'Credit packs and auto-refill', 'values': {k: 'Yes' for k in srv.PLANS}},
        {'label': 'Ranking grids and saved reports', 'values': {k: 'Yes' for k in srv.PLANS}},
        {'label': 'CSV exports and point insights', 'values': {k: 'Yes' for k in srv.PLANS}},
        {'label': 'Affiliate program', 'values': {k: 'Yes' for k in srv.PLANS}},
    ], 'note': 'Read from the same settings the app enforces, so this table and the customer view cannot disagree. Live plan differences are price, credits and locations. The Agency-only rows are planned features: each shows its real status (Coming soon until built).'}
    for name, desc, status in AGENCY_ONLY:
        label = 'Included' if status == 'live' else 'Coming soon'
        matrix['rows'].append({'label': name, 'exclusive': True, 'plan': 'agency', 'status': status, 'desc': desc,
                               'values': {k: (label if k == 'agency' else 'Not included') for k in srv.PLANS}})
    return matrix


def view_as_targets(handler, c):
    srv = _server(handler)
    _ensure_affiliate_tables(c)
    affs = {r['account_id'] for r in c.execute('SELECT account_id FROM affiliates').fetchall()}
    out = []
    for a in c.execute('SELECT id, email, name, plan FROM accounts ORDER BY email').fetchall():
        if srv.is_admin(a['email']) or a['email'].startswith(SAMPLE_PREFIX) or a['email'].endswith('@example.test'):
            continue
        out.append({'id': a['id'], 'name': a['name'], 'email': a['email'], 'plan': a['plan'], 'affiliate': a['id'] in affs})
    return {'matrix': plan_matrix(srv), 'plans': [{'id': k, 'name': v['name'], 'credits': v['credits'], 'locations': v['locations'], 'price': v['price'], 'annual_price': v['annual_price'], 'annual_monthly': v['annual_monthly'], 'annual_saving': v['annual_saving']} for k, v in srv.PLANS.items()],
            'customers': out}


def view_as_start(handler, c, account, data):
    header = str((data or {}).get('view', ''))
    target, label = resolve_view_as(handler, c, header)
    if not target:
        return handler.respond({'error': 'Pick a plan or a customer to view.'}, 400)
    if header.startswith('customer:'):
        c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?)',
                  (f'viewas:{int(time.time())}:{_secrets.token_hex(4)}', time.time(), json.dumps({'at': _now(), 'admin': account['email'], 'target': target['email'], 'label': label})))
        c.commit()
    return handler.respond({'ok': True, 'label': label, 'view': header, 'customer': header.startswith('customer:')})


def view_as_log(c):
    rows = c.execute("SELECT results FROM serp_cache WHERE key LIKE ? ORDER BY created DESC LIMIT 50", ('viewas:%',)).fetchall()
    out = []
    for r in rows:
        try:
            out.append(json.loads(r['results']))
        except Exception:
            pass
    return {'log': out}


# ---------------------------------------------------------------- Admin AI platform test (ChatGPT / Gemini through DataForSEO's scraper API)
LLM_BASE = {'chatgpt': '/v3/ai_optimization/chat_gpt/llm_scraper', 'gemini': '/v3/ai_optimization/gemini/llm_scraper'}


def _dfs_get(path):
    login, pw = os.environ.get('DATAFORSEO_LOGIN'), os.environ.get('DATAFORSEO_PASSWORD')
    if not (login and pw):
        raise ValueError('DataForSEO is not connected.')
    token = base64.b64encode((login + ':' + pw).encode()).decode()
    req = urllib.request.Request('https://api.dataforseo.com' + path, headers={'Authorization': 'Basic ' + token})
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise ValueError(f'DataForSEO returned HTTP {e.code}.') from None
    except Exception:
        raise ValueError('DataForSEO could not be reached.') from None


def llm_test_locations(query):
    data = _dfs_get(LLM_BASE['chatgpt'] + '/locations/ca')
    rows = ((data.get('tasks') or [{}])[0].get('result')) or []
    q = (query or '').lower()
    hit = [{'name': r.get('location_name'), 'type': r.get('location_type'), 'code': r.get('location_code')} for r in rows if not q or q in str(r.get('location_name', '')).lower()]
    return {'total_canada_locations': len(rows), 'types': sorted({str(r.get('location_type')) for r in rows}), 'matches': hit[:25]}


def llm_test_start(handler, c, account, data):
    srv = _server(handler)
    if not srv.provider.configured():
        return handler.respond({'error': 'DataForSEO is not connected.'}, 503)
    last = c.execute("SELECT created FROM serp_cache WHERE key LIKE ? ORDER BY created DESC LIMIT 1", ('llmtest:%',)).fetchone()
    if last and time.time() - float(last['created']) < 120:
        return handler.respond({'error': 'A test was started less than 2 minutes ago. Check its results first.'}, 429)
    keyword = str((data or {}).get('keyword') or '').strip()[:120]
    location = str((data or {}).get('location') or 'Canada').strip()[:120]
    runs = max(1, min(3, int((data or {}).get('runs') or 3)))
    if len(keyword) < 2:
        return handler.respond({'error': 'Enter a search keyword.'}, 400)
    tasks, spent = [], 0.0
    for platform, base in LLM_BASE.items():
        for _ in range(runs):
            try:
                payload = srv.provider.request(base + '/task_post', {'keyword': keyword, 'location_name': location, 'language_code': 'en', 'force_web_search': True, 'priority': 2, 'tag': platform}, 25)
                t = (payload.get('tasks') or [{}])[0]
            except Exception as e:
                tasks.append({'platform': platform, 'error': str(e)[:200]})
                continue
            if t.get('status_code') != 20100:
                tasks.append({'platform': platform, 'error': f"{t.get('status_code')}: {t.get('status_message')}"[:200]})
                continue
            spent += float(t.get('cost') or 0)
            tasks.append({'platform': platform, 'task_id': t.get('id'), 'cost': float(t.get('cost') or 0)})
    tid = _secrets.token_hex(6)
    c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?)', (f'llmtest:{tid}', time.time(), json.dumps({'keyword': keyword, 'location': location, 'business': str((data or {}).get('business') or '')[:120], 'tasks': tasks})))
    c.commit()
    return handler.respond({'id': tid, 'keyword': keyword, 'location': location, 'posted_cost': round(spent, 4), 'tasks': tasks})


def llm_test_collect(handler, c, tid):
    row = c.execute('SELECT results FROM serp_cache WHERE key=?', (f'llmtest:{tid}',)).fetchone()
    if not row:
        return {'error': 'Test not found.'}
    meta = json.loads(row['results'])
    biz = re.sub(r'\W+', ' ', meta.get('business', '').lower()).strip()
    out, total = [], 0.0
    for t in meta['tasks']:
        if t.get('error') or not t.get('task_id'):
            out.append({'platform': t['platform'], 'state': 'failed to start', 'error': t.get('error')})
            continue
        try:
            d = _dfs_get(LLM_BASE[t['platform']] + '/task_get/advanced/' + t['task_id'])
        except ValueError as e:
            out.append({'platform': t['platform'], 'state': 'check failed', 'error': str(e)})
            continue
        task = (d.get('tasks') or [{}])[0]
        code = task.get('status_code')
        res = ((task.get('result')) or [None])[0]
        if code != 20000 or not res:
            out.append({'platform': t['platform'], 'state': 'still running' if code in (40601, 40602, 20100) else f"{code}: {task.get('status_message')}"})
            continue
        cost = float(task.get('cost') or t.get('cost') or 0)
        total += cost
        md = str(res.get('markdown') or '')
        items = res.get('items') or []
        kinds = sorted({str(i.get('type')) for i in items if isinstance(i, dict)})
        text = re.sub(r'\W+', ' ', md.lower())
        out.append({'platform': t['platform'], 'state': 'done', 'cost': cost, 'sources': len(res.get('sources') or []), 'brands': len(res.get('brand_entities') or []),
                    'item_types': kinds, 'has_local_businesses': any('local_business' in k for k in kinds),
                    'mentions_business': bool(biz and len(biz) >= 4 and biz in text), 'excerpt': md[:360]})
    return {'keyword': meta['keyword'], 'location': meta['location'], 'results': out, 'cost_so_far': round(total, 4)}

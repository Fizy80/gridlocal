"""Newer API endpoints live here so that server.py rarely needs to change.

server.py calls handle_get / handle_post for any /api path it does not know. Return a response
(the result of handler.respond) when the path is handled, or None to let server.py answer 404.
"""
import json
import sys


def _server(handler):
    """The running server module (named 'server' on Vercel, '__main__' when run directly)."""
    return sys.modules[type(handler).__module__]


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
    customers = []
    for acct in c.execute("SELECT id, email, name, plan FROM accounts ORDER BY email").fetchall():
        led = ledgers.get(acct['id'], {})
        st = stats.get(acct['id'])
        ms = month_stats.get(acct['id'])
        plan = srv.PLANS.get(acct['plan'], {})
        auto = led.get('auto') or {}
        is_admin = bool(srv.is_admin(acct['email']))
        price = 0 if is_admin else plan.get('price', 0)
        allowance = int(plan.get('credits', 0))
        used_month = int(ms['credits']) if ms else 0
        month_cost = round(float(ms['cost']), 4) if ms else 0.0
        month_packs = float(led.get('spent', 0)) if led.get('since') == month else 0.0
        month_margin = round(price + month_packs - month_cost, 2)
        last_scan = st['last_scan'] if st else None
        customers.append({
            'name': acct['name'], 'email': acct['email'], 'plan': acct['plan'], 'plan_price': price,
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
        by_plan.append({'id': pid, 'name': plan['name'], 'price': plan['price'], 'count': n, 'mrr': round(n * plan['price'], 2)})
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
    return {'kpis': kpis, 'plans': by_plan, 'customers': customers,
            'note': 'MRR and pack revenue are demo figures: no payment is taken until checkout is connected. Provider cost comes from live scans only. '
                    'Inactive means no scan in 30 days, a churn-risk signal rather than a cancellation. Monthly margin = plan price + this month\'s pack purchases - this month\'s provider cost.'}


def handle_get(handler, c, account, path):
    if path == '/api/admin/customers':
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        return handler.respond({'customers': admin_customers(handler, c)})
    if path == '/api/admin/overview':
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        return handler.respond(admin_overview(handler, c))
    return None


def handle_post(handler, c, account, aid, path, data):
    return None

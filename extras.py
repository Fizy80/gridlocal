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
    srv = _server(handler)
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
    customers = []
    for acct in c.execute("SELECT id, email, name, plan FROM accounts ORDER BY email").fetchall():
        led = ledgers.get(acct['id'], {})
        st = stats.get(acct['id'])
        plan = srv.PLANS.get(acct['plan'], {})
        auto = led.get('auto') or {}
        customers.append({
            'name': acct['name'], 'email': acct['email'], 'plan': acct['plan'], 'plan_price': plan.get('price', 0),
            'admin': bool(srv.is_admin(acct['email'])),
            'packs': int(led.get('packs', 0)), 'credits_bought': int(led.get('bought', 0)),
            'pack_revenue': round(float(led.get('spent', 0)), 2),
            'auto_refill': bool(auto.get('enabled')),
            'scans': int(st['scans']) if st else 0, 'credits_used': int(st['credits']) if st else 0,
            'provider_cost': round(float(st['cost']), 4) if st else 0.0,
            'last_scan': st['last_scan'] if st else None,
        })
    customers.sort(key=lambda x: (x['pack_revenue'] + x['plan_price']), reverse=True)
    totals = {
        'customers': len(customers),
        'packs': sum(x['packs'] for x in customers),
        'pack_revenue': round(sum(x['pack_revenue'] for x in customers), 2),
        'provider_cost': round(sum(x['provider_cost'] for x in customers), 4),
    }
    return {'customers': customers, 'totals': totals,
            'note': 'Pack revenue counts demo purchases (no payment is taken until checkout is connected). Provider cost is from live scans only.'}


def handle_get(handler, c, account, path):
    if path == '/api/admin/customers':
        if not _server(handler).is_admin(account['email']):
            return handler.respond({'error': 'Admins only.'}, 403)
        return handler.respond(admin_customers(handler, c))
    return None


def handle_post(handler, c, account, aid, path, data):
    return None

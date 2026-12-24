"""Agency Stage A: scheduled recurring scans and white-label client report links.

Everything here is Agency-only (and the owner). Storage is the serp_cache key/value table:
  sched:<aid>      list of schedules for an account
  brand:<aid>      {name, color, logo (small data URL), footer}
  reports:<aid>    list of share tokens the account created
  report:<token>   {aid, business_id, keyword, platform, created, revoked}
A daily Vercel cron calls /api/cron/schedules, which runs every schedule that is due.
"""
import datetime as dt
import json
import re
import secrets
import time

import extras
import verification

MAX_SCHEDULES = 25
SIZES = (3, 5, 7)
FREQUENCIES = {'daily': 1, 'weekly': 7, 'monthly': 30}
SPACING_KM = 0.6          # same default as the Map explorer
CRON_BUDGET = 50          # seconds of work per cron call (Vercel allows 60)
MAX_LOGO_CHARS = 150_000
MAX_SCHEDULE_SHARE = 0.7   # active schedules may plan to use at most 70% of the monthly plan credits
RESERVE_SHARE = 0.1        # a scheduled run never takes the last 10% of the plan's monthly credits


def _srv(handler=None):
    return extras._server(handler)


def _get(c, key):
    row = c.execute('SELECT results FROM serp_cache WHERE key=?', (key,)).fetchone()
    try:
        return json.loads(row['results']) if row else None
    except Exception:
        return None


def _put(c, key, value):
    c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET created=excluded.created, results=excluded.results',
              (key, time.time(), json.dumps(value)))


def _today():
    return dt.datetime.now(dt.timezone.utc).date()


def is_agency(srv, account):
    return bool(srv.is_admin(account['email']) or account['plan'] == 'agency')


def _next_run(frequency, frm=None):
    return ((frm or _today()) + dt.timedelta(days=FREQUENCIES[frequency])).isoformat()


# ---------------------------------------------------------------- schedules

def _decorate(c, srv, aid, sched):
    b = c.execute('SELECT name FROM businesses WHERE id=? AND account_id=?', (sched['business_id'], aid)).fetchone()
    return {**sched, 'business_name': b['name'] if b else '(deleted location)', 'units': srv.scan_units(sched['platform'], sched['size'])}


def list_schedules(handler, c, account):
    srv = _srv(handler)
    aid = account['id']
    items = [_decorate(c, srv, aid, s) for s in (_get(c, 'sched:' + aid) or [])]
    return handler.respond({'schedules': items, 'max': MAX_SCHEDULES, 'sizes': list(SIZES), 'frequencies': list(FREQUENCIES),
                            'platforms': {k: v['name'] for k, v in srv.PLATFORMS.items() if v['kind'] == 'grid' and v['live']},
                            'credit_rates': srv.CREDITS_PER_POINT})


def create_schedule(handler, c, account, data):
    srv = _srv(handler)
    aid = account['id']
    items = _get(c, 'sched:' + aid) or []
    if len(items) >= MAX_SCHEDULES:
        raise ValueError(f'You can keep up to {MAX_SCHEDULES} schedules. Delete one to add another.')
    b = c.execute('SELECT * FROM businesses WHERE id=? AND account_id=?', (data.get('business_id'), aid)).fetchone()
    if not b:
        return handler.respond({'error': 'Location not found.'}, 404)
    keyword = srv.text_field(data, 'keyword', 2, 120)
    platform = data.get('platform', 'google_maps')
    if platform not in srv.PLATFORMS or srv.PLATFORMS[platform]['kind'] != 'grid' or not srv.PLATFORMS[platform]['live']:
        raise ValueError('Choose a map or AI grid platform.')
    size = data.get('size')
    if size not in SIZES:
        raise ValueError('Scheduled scans can use a 3 × 3, 5 × 5 or 7 × 7 grid.')
    frequency = data.get('frequency')
    if frequency not in FREQUENCIES:
        raise ValueError('Choose daily, weekly or monthly.')
    if not srv.is_admin(account['email']):
        plan_credits = srv.plan_def(account['plan']).get('credits', 0)
        per_month = lambda x: srv.scan_units(x['platform'], x['size']) * 30 / FREQUENCIES[x['frequency']]
        planned = sum(per_month(x) for x in items if x.get('active')) + per_month({'platform': platform, 'size': size, 'frequency': frequency})
        if planned > plan_credits * MAX_SCHEDULE_SHARE:
            raise ValueError(f'Your schedules would use about {round(planned):,} credits a month, over the {round(plan_credits * MAX_SCHEDULE_SHARE):,} we allow for scheduled scans on your plan. Pause a schedule, choose a smaller grid or repeat less often.')
    s = {'id': secrets.token_hex(6), 'business_id': b['id'], 'keyword': keyword, 'platform': platform, 'size': size, 'frequency': frequency,
         'active': True, 'paused_reason': None, 'next_run': _today().isoformat(), 'created': dt.datetime.now(dt.timezone.utc).isoformat(),
         'last_run': None, 'last_scan_id': None, 'last_status': 'Waiting for the first run', 'runs': []}
    items.append(s)
    _put(c, 'sched:' + aid, items)
    c.commit()
    return handler.respond({'ok': True, 'schedule': _decorate(c, srv, aid, s)}, 201)


def update_schedule(handler, c, account, data):
    aid = account['id']
    items = _get(c, 'sched:' + aid) or []
    s = next((x for x in items if x['id'] == data.get('id')), None)
    if not s:
        return handler.respond({'error': 'Schedule not found.'}, 404)
    action = data.get('action')
    if action == 'delete':
        items.remove(s)
    elif action == 'pause':
        s.update({'active': False, 'paused_reason': 'Paused by you'})
    elif action == 'resume':
        s.update({'active': True, 'paused_reason': None, 'next_run': _today().isoformat()})
    else:
        raise ValueError('Unknown action.')
    _put(c, 'sched:' + aid, items)
    c.commit()
    return handler.respond({'ok': True})


def _month_credits(c, aid):
    month = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m')
    return c.execute('SELECT COALESCE(SUM(credits),0) FROM scans WHERE account_id=? AND created LIKE ?', (aid, month + '%')).fetchone()[0]


def run_schedule(c, srv, account, s, budget):
    """Run one schedule now. Updates the schedule dict in place and returns a short outcome string.
    Never raises for expected problems: they pause or skip the schedule and say why."""
    aid = account['id']
    now = dt.datetime.now(dt.timezone.utc).isoformat()
    s['last_run'] = now
    if not is_agency(srv, account):
        s.update({'active': False, 'paused_reason': 'Paused: your plan no longer includes scheduled scans', 'last_status': 'Paused'})
        return s['paused_reason']
    b = c.execute('SELECT * FROM businesses WHERE id=? AND account_id=?', (s['business_id'], aid)).fetchone()
    if not b:
        s.update({'active': False, 'paused_reason': 'Paused: the location was deleted', 'last_status': 'Paused'})
        return s['paused_reason']
    platform, size, keyword = s['platform'], s['size'], s['keyword']
    units = srv.scan_units(platform, size)
    if not srv.is_admin(account['email']):
        left = srv.credit_status(c, account, _month_credits(c, aid))['left']
        reserve = round(srv.plan_def(account['plan']).get('credits', 0) * RESERVE_SHARE)
        if units + reserve > left:
            s.update({'active': False, 'paused_reason': f'Paused to protect your credits ({left:,} left, a run needs {units:,} and we keep {reserve:,} free for manual scans). Buy credits, then resume.', 'last_status': 'Paused'})
            return s['paused_reason']
    lat, lng = b['lat'], b['lng']
    live = bool(srv.live_allowed(account) and srv.platform_ready(platform, account)
                and (platform != 'google_maps' or b['place_id']) and not verification.gate(c, account, srv.is_admin(account['email'])))
    if live:
        blocked = extras.check_scan_allowed(None, c, account, platform, size * size)
        if blocked:
            s.update({'last_status': 'Skipped: ' + blocked, 'next_run': _next_run(s['frequency'])})
            return s['last_status']
        sid = secrets.token_hex(16)
        points = [{**p, 'status': 'pending', 'rank': None, 'competitors': []} for p in srv.grid(lat, lng, size, SPACING_KM)]
        c.execute('INSERT INTO scans(id,account_id,business_id,created,keyword,size,spacing,credits,mode,results,status,center_lat,center_lng,platform) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                  (sid, aid, b['id'], now, keyword, size, SPACING_KM, units, 'live', json.dumps(points), 'running', lat, lng, platform))
        c.commit()
        srv.advance_scan(sid, max(5, budget), 4)
        row = c.execute('SELECT status, credits FROM scans WHERE id=?', (sid,)).fetchone()
        status = row['status'] if row else 'running'
        mode, credits = 'live', (row['credits'] if row else units)
    else:
        sid = srv.Handler.save_scan(None, c, aid, b, keyword, size, SPACING_KM, (lat, lng), platform=platform)
        c.commit()
        status, mode, credits = 'complete', 'demo', units
    s['last_scan_id'] = sid
    s['last_status'] = ('Sample data scan' if mode == 'demo' else 'Real scan') + f' {status}'
    s['runs'] = ([{'at': now, 'scan_id': sid, 'mode': mode, 'status': status, 'credits': credits}] + s.get('runs', []))[:10]
    s['next_run'] = _next_run(s['frequency'])
    return s['last_status']


def run_now(handler, c, account, data):
    srv = _srv(handler)
    aid = account['id']
    items = _get(c, 'sched:' + aid) or []
    s = next((x for x in items if x['id'] == data.get('id')), None)
    if not s:
        return handler.respond({'error': 'Schedule not found.'}, 404)
    outcome = run_schedule(c, srv, account, s, 35)
    _put(c, 'sched:' + aid, items)
    c.commit()
    return handler.respond({'ok': True, 'message': outcome, 'schedule': _decorate(c, srv, aid, s)})


def cron(handler, c):
    """Daily tick: finish scans still running, then run every active schedule that is due."""
    srv = _srv(handler)
    deadline = time.time() + CRON_BUDGET
    resumed = 0
    for r in c.execute("SELECT id FROM scans WHERE status='running' AND created>?", (srv.running_cutoff(),)).fetchall():
        if time.time() > deadline - 10:
            break
        srv.advance_scan(r['id'], max(5, deadline - time.time() - 5), 4)
        resumed += 1
    ran, skipped = 0, 0
    today = _today().isoformat()
    for row in c.execute("SELECT key FROM serp_cache WHERE key LIKE ?", ('sched:%',)).fetchall():
        aid = row['key'][6:]
        items = _get(c, row['key']) or []
        acct = c.execute('SELECT * FROM accounts WHERE id=?', (aid,)).fetchone()
        changed = False
        for s in items:
            if not s.get('active') or s.get('next_run', today) > today:
                continue
            if time.time() > deadline - 8 or not acct:
                skipped += 1   # still due: the next tick picks it up
                continue
            try:
                run_schedule(c, srv, acct, s, deadline - time.time() - 3)
                ran += 1
            except Exception as e:   # one bad schedule must not stop the others
                s.update({'last_status': 'Error: ' + str(e)[:120], 'next_run': _next_run(s['frequency'])})
            changed = True
        if changed:
            _put(c, row['key'], items)
            c.commit()
    return handler.respond({'ok': True, 'resumed': resumed, 'ran': ran, 'still_due': skipped})


# ---------------------------------------------------------------- white-label branding and report links

DEFAULT_BRAND = {'name': '', 'color': '#ff6a3d', 'logo': '', 'footer': ''}


def get_brand(c, aid):
    return {**DEFAULT_BRAND, **(_get(c, 'brand:' + aid) or {})}


def save_brand(handler, c, account, data):
    srv = _srv(handler)
    name = srv.text_field(data, 'name', 2, 60)
    color = data.get('color', '')
    if not isinstance(color, str) or not re.fullmatch(r'#[0-9a-fA-F]{6}', color):
        raise ValueError('Choose a brand color.')
    logo = data.get('logo', '')
    if logo:
        if not isinstance(logo, str) or not re.match(r'^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$', logo) or len(logo) > MAX_LOGO_CHARS:
            raise ValueError('The logo must be a PNG, JPG or WebP image under about 100 KB.')
    footer = data.get('footer', '')
    if not isinstance(footer, str) or len(footer) > 200:
        raise ValueError('The footer text can be up to 200 characters.')
    _put(c, 'brand:' + account['id'], {'name': name, 'color': color, 'logo': logo or '', 'footer': footer.strip()})
    c.commit()
    return handler.respond({'ok': True})


def list_reports(handler, c, account):
    aid = account['id']
    out = []
    for tok in _get(c, 'reports:' + aid) or []:
        r = _get(c, 'report:' + tok)
        if not r or r.get('revoked'):
            continue
        b = c.execute('SELECT name FROM businesses WHERE id=? AND account_id=?', (r['business_id'], aid)).fetchone()
        out.append({'token': tok, 'business_name': b['name'] if b else '(deleted location)', 'keyword': r['keyword'], 'platform': r['platform'], 'created': r['created']})
    # Keyword/platform combinations the account has scanned, to build links from.
    combos = [dict(r) for r in c.execute("SELECT s.business_id, b.name AS business_name, s.keyword, s.platform, COUNT(*) AS scans FROM scans s JOIN businesses b ON b.id=s.business_id WHERE s.account_id=? AND s.status IN ('complete','partial') GROUP BY s.business_id, b.name, s.keyword, s.platform ORDER BY MAX(s.created) DESC LIMIT 60", (aid,)).fetchall()]
    return handler.respond({'reports': out, 'combos': combos, 'brand': get_brand(c, aid)})


def create_report(handler, c, account, data):
    srv = _srv(handler)
    aid = account['id']
    b = c.execute('SELECT id FROM businesses WHERE id=? AND account_id=?', (data.get('business_id'), aid)).fetchone()
    keyword = srv.text_field(data, 'keyword', 2, 120)
    platform = data.get('platform', 'google_maps')
    if not b or platform not in srv.PLATFORMS:
        return handler.respond({'error': 'Location not found.'}, 404)
    has = c.execute("SELECT 1 FROM scans WHERE account_id=? AND business_id=? AND keyword=? AND platform=? AND status IN ('complete','partial') LIMIT 1", (aid, b['id'], keyword, platform)).fetchone()
    if not has:
        raise ValueError('Run a scan for this location and keyword first, then share it.')
    if len(_get(c, 'reports:' + aid) or []) >= 200:
        raise ValueError('You have reached the limit of 200 report links. Revoke some first.')
    token = secrets.token_urlsafe(18)
    _put(c, 'report:' + token, {'aid': aid, 'business_id': b['id'], 'keyword': keyword, 'platform': platform, 'created': dt.datetime.now(dt.timezone.utc).isoformat(), 'revoked': False})
    _put(c, 'reports:' + aid, (_get(c, 'reports:' + aid) or []) + [token])
    c.commit()
    return handler.respond({'ok': True, 'token': token}, 201)


def revoke_report(handler, c, account, data):
    tok = data.get('token')
    r = _get(c, 'report:' + str(tok)) if isinstance(tok, str) and re.fullmatch(r'[A-Za-z0-9_-]{10,40}', tok) else None
    if not r or r['aid'] != account['id']:
        return handler.respond({'error': 'Report link not found.'}, 404)
    r['revoked'] = True
    _put(c, 'report:' + tok, r)
    c.commit()
    return handler.respond({'ok': True})


def _stats(points):
    ok = [p for p in points if p.get('status') not in ('pending', 'error')]
    found = [p['rank'] for p in ok if p.get('rank')]
    return {'avg': round(sum(found) / len(found), 1) if found else None,
            'top3': round(100 * sum(1 for r in found if r <= 3) / len(ok)) if ok else None,
            'found': len(found), 'total': len(points)}


def public_report(handler, c, token):
    """Public, read-only data for a shared report. Costs, competitors and account details are never included."""
    r = _get(c, 'report:' + token) if re.fullmatch(r'[A-Za-z0-9_-]{10,40}', token or '') else None
    if not r or r.get('revoked'):
        return handler.respond({'error': 'This report link is no longer available.'}, 404)
    aid = r['aid']
    b = c.execute('SELECT name, address FROM businesses WHERE id=? AND account_id=?', (r['business_id'], aid)).fetchone()
    rows = c.execute("SELECT created, results, mode, size FROM scans WHERE account_id=? AND business_id=? AND keyword=? AND platform=? AND status IN ('complete','partial') ORDER BY created DESC LIMIT 20",
                     (aid, r['business_id'], r['keyword'], r['platform'])).fetchall()
    if not b or not rows:
        return handler.respond({'error': 'This report has no scans yet.'}, 404)
    history = []
    for row in reversed(rows):
        st = _stats(json.loads(row['results']))
        history.append({'created': row['created'], 'mode': row['mode'], **st})
    latest = rows[0]
    pts = json.loads(latest['results'])
    brand = get_brand(c, aid)
    return handler.respond({
        'brand': {'name': brand['name'], 'color': brand['color'], 'logo': brand['logo'], 'footer': brand['footer']},
        'business': {'name': b['name'], 'address': b['address']}, 'keyword': r['keyword'], 'platform': _srv(handler).PLATFORMS.get(r['platform'], {}).get('name', r['platform']),
        'latest': {'created': latest['created'], 'mode': latest['mode'], 'size': latest['size'], **_stats(pts),
                   'points': [{'lat': p.get('lat'), 'lng': p.get('lng'), 'rank': p.get('rank'), 'status': p.get('status'), 'mentioned': bool(p.get('mentioned'))} for p in pts]},
        'history': history,
        'scans': [{'created': r['created'], 'mode': r['mode'], 'size': r['size'], 'points': [{'row': p.get('row'), 'col': p.get('col'), 'lat': p.get('lat'), 'lng': p.get('lng'), 'rank': p.get('rank')} for p in json.loads(r['results'])]} for r in reversed(rows)]})


# ---------------------------------------------------------------- competitor tracking (Stage B)

def _key(p):
    return (p.get('row'), p.get('col')) if p.get('row') is not None else (p.get('lat'), p.get('lng'))


def overtakes(prev_pts, last_pts):
    """Competitors that now outrank the client in spots where the client used to be ahead of them (or they were absent)."""
    before = {_key(p): p for p in prev_pts if p.get('status') not in ('pending', 'error')}
    found = {}
    for p in last_pts:
        if p.get('status') in ('pending', 'error'):
            continue
        old = before.get(_key(p))
        if not old:
            continue
        mine_now, mine_old = p.get('rank') or 99, old.get('rank') or 99
        old_comp = {x.get('name'): x.get('rank') or 99 for x in old.get('competitors') or [] if not x.get('target')}
        for x in p.get('competitors') or []:
            n, r = x.get('name'), x.get('rank')
            if x.get('target') or not n or not r:
                continue
            if r < mine_now and old_comp.get(n, 99) > mine_old:
                found.setdefault(n, []).append({'row': p.get('row'), 'col': p.get('col'), 'them': r, 'you': p.get('rank')})
    return found


def _mutes(c, aid):
    return _get(c, 'mute:' + aid) or []


def mute(handler, c, account, data, on):
    aid = account['id']
    b = c.execute('SELECT name FROM businesses WHERE id=? AND account_id=?', (data.get('business_id'), aid)).fetchone()
    if not b:
        return handler.respond({'error': 'Location not found.'}, 404)
    comp = data.get('competitor')
    if comp is not None and (not isinstance(comp, str) or not 0 < len(comp) <= 200):
        raise ValueError('Invalid competitor.')
    rule = {'business_id': data['business_id'], 'competitor': comp}
    rules = [r for r in _mutes(c, aid) if r != rule]
    if on:
        if len(rules) >= 200:
            raise ValueError('You have muted the maximum number of alerts. Unmute some first.')
        rules.append(rule)
    _put(c, 'mute:' + aid, rules)
    c.commit()
    return handler.respond({'ok': True})


def alerts(handler, c, account):
    aid = account['id']
    rules = _mutes(c, aid)
    out = []
    for combo in c.execute("SELECT s.business_id, b.name AS business_name, s.keyword, s.platform FROM scans s JOIN businesses b ON b.id=s.business_id WHERE s.account_id=? AND s.status IN ('complete','partial') GROUP BY s.business_id, b.name, s.keyword, s.platform ORDER BY MAX(s.created) DESC LIMIT 40", (aid,)).fetchall():
        rows = c.execute("SELECT created, results, mode FROM scans WHERE account_id=? AND business_id=? AND keyword=? AND platform=? AND status IN ('complete','partial') ORDER BY created DESC LIMIT 2",
                         (aid, combo['business_id'], combo['keyword'], combo['platform'])).fetchall()
        if len(rows) < 2:
            continue
        for name, spots in overtakes(json.loads(rows[1]['results']), json.loads(rows[0]['results'])).items():
            if any(r['business_id'] == combo['business_id'] and r['competitor'] in (None, name) for r in rules):
                continue
            out.append({'business_id': combo['business_id'], 'business_name': combo['business_name'], 'keyword': combo['keyword'], 'platform': combo['platform'], 'competitor': name,
                        'spots': len(spots), 'where': spots[:6], 'since': rows[1]['created'], 'on': rows[0]['created'], 'sample': rows[0]['mode'] != 'live'})
    out.sort(key=lambda a: (-a['spots'], a['on']))
    names = {r['id']: r['name'] for r in c.execute('SELECT id, name FROM businesses WHERE account_id=?', (aid,)).fetchall()}
    muted = [{**r, 'business_name': names.get(r['business_id'], '(deleted location)')} for r in rules]
    return handler.respond({'alerts': out[:30], 'muted': muted})


def competitors(handler, c, account, query):
    """Per-scan standing of the target and the competitors that appeared, from data scans already stored (no provider cost)."""
    aid = account['id']
    q = lambda k: (query.get(k) or [''])[0]
    b = c.execute('SELECT id, name FROM businesses WHERE id=? AND account_id=?', (q('business_id'), aid)).fetchone()
    if not b:
        return handler.respond({'error': 'Location not found.'}, 404)
    rows = c.execute("SELECT created, results, mode FROM scans WHERE account_id=? AND business_id=? AND keyword=? AND platform=? AND status IN ('complete','partial') ORDER BY created DESC LIMIT 20",
                     (aid, b['id'], q('keyword'), q('platform') or 'google_maps')).fetchall()
    rows = list(reversed(rows))
    per_scan, names = [], {}
    for r in rows:
        pts = [p for p in json.loads(r['results']) if p.get('status') not in ('pending', 'error')]
        stat = {}
        for p in pts:
            for comp in p.get('competitors') or []:
                n = comp.get('name')
                if not n or comp.get('target'):
                    continue
                e = stat.setdefault(n, {'ranks': [], 'top3': 0})
                if comp.get('rank'):
                    e['ranks'].append(comp['rank'])
                    e['top3'] += comp['rank'] <= 3
        total = len(pts) or 1
        own = _stats(pts)
        per_scan.append({'created': r['created'], 'mode': r['mode'], 'you': own,
                         'comps': {n: {'avg': round(sum(e['ranks']) / len(e['ranks']), 1) if e['ranks'] else None, 'top3': round(100 * e['top3'] / total), 'seen': round(100 * len(e['ranks']) / total)} for n, e in stat.items()}})
        for n, e in stat.items():
            names[n] = names.get(n, 0) + len(e['ranks'])
    top = [n for n, _ in sorted(names.items(), key=lambda kv: -kv[1])[:8]]
    out = []
    for n in top:
        series = [sc['comps'].get(n) for sc in per_scan]
        last = next((x for x in reversed(series) if x), None)
        prev = next((x for x in reversed(series[:-1]) if x), None) if len(series) > 1 else None
        delta = round(last['top3'] - prev['top3']) if last and prev else None
        out.append({'name': n, 'latest': last, 'top3_change': delta, 'series': [x['top3'] if x else None for x in series]})
    return handler.respond({'business': b['name'], 'dates': [sc['created'] for sc in per_scan], 'you': {'latest': per_scan[-1]['you'] if per_scan else None, 'series': [sc['you']['top3'] for sc in per_scan]},
                            'competitors': out, 'sample': any(sc['mode'] != 'live' for sc in per_scan)})


# ---------------------------------------------------------------- routing (called from extras.handle_get / handle_post)

def handle_get(handler, c, account, path):
    srv = _srv(handler)
    if not path.startswith('/api/agency/'):
        return None
    if not is_agency(srv, account):
        handler.respond({'error': 'These tools are part of the Agency plan.'}, 403)
        return True
    if path == '/api/agency/schedules':
        list_schedules(handler, c, account)
    elif path == '/api/agency/brand':
        handler.respond({'brand': get_brand(c, account['id'])})
    elif path == '/api/agency/reports':
        list_reports(handler, c, account)
    elif path == '/api/agency/alerts':
        alerts(handler, c, account)
    elif path == '/api/agency/competitors':
        competitors(handler, c, account, __import__('urllib.parse', fromlist=['x']).parse_qs(__import__('urllib.parse', fromlist=['x']).urlparse(handler.path).query))
    else:
        return None
    return True


def handle_post(handler, c, account, aid, path, data):
    srv = _srv(handler)
    if not path.startswith('/api/agency/'):
        return None
    if not is_agency(srv, account):
        handler.respond({'error': 'These tools are part of the Agency plan.'}, 403)
        return True
    routes = {'/api/agency/schedules': create_schedule, '/api/agency/schedules/update': update_schedule, '/api/agency/schedules/run': run_now,
              '/api/agency/brand': save_brand, '/api/agency/reports': create_report, '/api/agency/reports/revoke': revoke_report,
              '/api/agency/alerts/mute': lambda h, c, a, d: mute(h, c, a, d, True), '/api/agency/alerts/unmute': lambda h, c, a, d: mute(h, c, a, d, False)}
    fn = routes.get(path)
    if not fn:
        return None
    fn(handler, c, account, data)
    return True

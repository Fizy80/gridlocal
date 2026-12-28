"""Agency Stage A: scheduled recurring scans and white-label client report links.

Everything here is Agency-only (and the owner). Storage is the serp_cache key/value table:
  sched:<aid>      list of schedules for an account
  brand:<aid>      {name, color, logo (small data URL), footer}
  reports:<aid>    list of share tokens the account created
  report:<token>   {aid, business_id, keyword, platform, created, revoked}
A daily Vercel cron calls /api/cron/schedules, which runs every schedule that is due.
"""
import datetime as dt
import hashlib
import json
import re
import secrets
import time

import density
import nap
import extras
import provider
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
        if status in ('complete', 'partial') and budget >= 20:   # the website check can take up to ~25 s, so skip it when time is short
            auto_nap(c, aid, b)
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
    combos = [dict(r) for r in c.execute("SELECT s.business_id, b.name AS business_name, s.keyword, s.platform, COUNT(*) AS scans FROM scans s JOIN businesses b ON b.id=s.business_id WHERE s.account_id=? AND s.keyword NOT LIKE 'Prospecting:%' AND s.status IN ('complete','partial') GROUP BY s.business_id, b.name, s.keyword, s.platform ORDER BY MAX(s.created) DESC LIMIT 60", (aid,)).fetchall()]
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


def ai_gap(c, aid, bid, keyword, platform, maps_pts, size):
    """Maps vs AI: where the business is top 3 on a map scan but an AI answer at the same grid point does not name it.
    Uses the latest AI Mode / AI Overviews scan of the same location, keyword and grid size. Nothing is run or charged."""
    if platform not in ('google_maps', 'apple_maps'):
        return None
    mine = {_key(p): p for p in maps_pts if p.get('status') not in ('pending', 'error')}
    out = []
    for plat, label in (('ai_mode', 'AI Mode'), ('ai_overviews', 'AI Overviews')):
        row = c.execute("SELECT created, results FROM scans WHERE account_id=? AND business_id=? AND keyword=? AND platform=? AND size=? AND status IN ('complete','partial') ORDER BY created DESC LIMIT 1",
                        (aid, bid, keyword, plat, size)).fetchone()
        if not row:
            continue
        pairs = [(mine[_key(p)], p) for p in json.loads(row['results']) if p.get('status') not in ('pending', 'error') and _key(p) in mine]
        if not pairs:
            continue
        top3 = [(m, p) for m, p in pairs if m.get('rank') and m['rank'] <= 3]
        out.append({'platform': label, 'created': row['created'], 'compared': len(pairs), 'ai_named': sum(1 for _, p in pairs if p.get('mentioned')),
                    'maps_top3': len(top3), 'gap': sum(1 for _, p in top3 if not p.get('mentioned')),
                    'cells': [{'row': m.get('row'), 'col': m.get('col'), 'rank': m.get('rank'), 'named': bool(p.get('mentioned'))} for m, p in pairs]})
    return out or None


def public_report(handler, c, token):
    """Public, read-only data for a shared report. Costs, competitors and account details are never included."""
    r = _get(c, 'report:' + token) if re.fullmatch(r'[A-Za-z0-9_-]{10,40}', token or '') else None
    if not r or r.get('revoked'):
        return handler.respond({'error': 'This report link is no longer available.'}, 404)
    aid = r['aid']
    b = c.execute('SELECT name, address FROM businesses WHERE id=? AND account_id=?', (r['business_id'], aid)).fetchone()
    rows = c.execute("SELECT created, results, mode, size, spacing FROM scans WHERE account_id=? AND business_id=? AND keyword=? AND platform=? AND status IN ('complete','partial') ORDER BY created DESC LIMIT 20",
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
    pub_cells = density.for_points(c, pts, latest['size'], latest['spacing'] or SPACING_KM)
    pub_trend = []
    if pub_cells:
        for row in reversed(rows):
            if row['size'] == latest['size']:
                rr = density.reach(json.loads(row['results']), pub_cells)
                pub_trend.append({'created': row['created'], 'pct_top3': rr['pct_top3'], 'homes_top3': rr['homes_top3']})
    return handler.respond({
        'brand': {'name': brand['name'], 'color': brand['color'], 'logo': brand['logo'], 'footer': brand['footer']},
        'business': {'name': b['name'], 'address': b['address']}, 'keyword': r['keyword'], 'platform': _srv(handler).PLATFORMS.get(r['platform'], {}).get('name', r['platform']),
        'latest': {'created': latest['created'], 'mode': latest['mode'], 'size': latest['size'], **_stats(pts),
                   'points': [{'lat': p.get('lat'), 'lng': p.get('lng'), 'rank': p.get('rank'), 'status': p.get('status'), 'mentioned': bool(p.get('mentioned'))} for p in pts]},
        'history': history,
        'meter': (lambda cfg: revenue_meter(pts, cfg, pub_cells) if cfg else None)(_get(c, _revenue_key(aid, r['business_id']))),
        'nap': (lambda v: {'checked': v['checked'], 'checks': [x for x in v['checks'] if x['status'] != 'cannot_compare']} if v and v.get('share') else None)(_get(c, f'nap:{aid}:{r["business_id"]}')),
        'reach': (density.reach(pts, pub_cells) if pub_cells else None), 'reach_trend': pub_trend,
        'ai_gap': ai_gap(c, aid, r['business_id'], r['keyword'], r['platform'], pts, latest['size']),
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
    for combo in c.execute("SELECT s.business_id, b.name AS business_name, s.keyword, s.platform FROM scans s JOIN businesses b ON b.id=s.business_id WHERE s.account_id=? AND s.keyword NOT LIKE 'Prospecting:%' AND s.status IN ('complete','partial') GROUP BY s.business_id, b.name, s.keyword, s.platform ORDER BY MAX(s.created) DESC LIMIT 40", (aid,)).fetchall():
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
    nap_alerts = []
    for row in c.execute('SELECT key FROM serp_cache WHERE key LIKE ?', (f'nap:{aid}:%',)).fetchall():
        v = _get(c, row['key']) or {}
        bid = row['key'].split(':', 2)[2]
        if v.get('new') and bid in names and not any(r['business_id'] == bid and r['competitor'] is None for r in rules):
            nap_alerts.append({'business_id': bid, 'business_name': names[bid], 'items': v['new'], 'checked': v['checked'], 'website': v.get('website')})
    muted = [{**r, 'business_name': names.get(r['business_id'], '(deleted location)')} for r in rules]
    return handler.respond({'alerts': out[:30], 'nap_alerts': nap_alerts, 'muted': muted})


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


# ---------------------------------------------------------------- Grid-to-Action: competitor X-ray, revenue meter, radius plan

def _latest_scan(c, aid, business_id, keyword, platform):
    return c.execute("SELECT id, created, results, mode, size, spacing, center_lat, center_lng FROM scans WHERE account_id=? AND business_id=? AND keyword=? AND platform=? AND status IN ('complete','partial') ORDER BY created DESC LIMIT 1",
                     (aid, business_id, keyword, platform or 'google_maps')).fetchone()


def _sample_profile(name, keyword, rank):
    h = hashlib.sha256((name + keyword).encode()).digest()
    cats = ['Contractor', 'Home improvement', 'Service establishment']
    return {'category': keyword.title() if h[0] % 3 == 0 else cats[h[1] % 3], 'rating': round(4.0 + (h[2] % 10) / 10, 1), 'reviews': 20 + h[3] % 200 + max(0, 6 - (rank or 6)) * 25,
            'photos': 5 + h[4] % 60, 'claimed': True, 'website': 'https://example.test/' + ('' if h[5] % 2 else 'locations/city')}


def _site_kind(url):
    if not url:
        return None
    path = re.sub(r'^https?://[^/]+', '', str(url)).strip('/')
    return 'homepage' if not path else 'inner page'


def xray(handler, c, account, query):
    aid = account['id']
    q = lambda k: (query.get(k) or [''])[0]
    b = c.execute('SELECT id, name FROM businesses WHERE id=? AND account_id=?', (q('business_id'), aid)).fetchone()
    sc = _latest_scan(c, aid, q('business_id'), q('keyword'), q('platform')) if b else None
    if not sc:
        return handler.respond({'error': 'Scan not found.'}, 404)
    pts = json.loads(sc['results'])
    try:
        row, col = int(q('row')), int(q('col'))
    except ValueError:
        raise ValueError('Pick a grid spot.')
    pt = next((p for p in pts if p.get('row') == row and p.get('col') == col), None)
    if not pt or pt.get('status') in ('pending', 'error'):
        return handler.respond({'error': 'No result for that spot.'}, 404)
    sample = sc['mode'] != 'live'
    keyword = q('keyword')
    words = [w for w in re.findall(r'[a-z0-9]+', keyword.lower()) if len(w) >= 4]
    comps = sorted(pt.get('competitors') or [], key=lambda x: x.get('rank') or 999)
    mine = next((x for x in comps if x.get('target')), None)
    if not mine:   # the client is not listed at this spot: borrow its profile from any spot where it is
        mine = next((x for p in pts for x in (p.get('competitors') or []) if x.get('target')), None)
    def row_of(x, rank):
        d = dict(x)
        if sample and not d.get('reviews'):
            d = {**_sample_profile(x.get('name', ''), keyword, rank), **{k: v for k, v in d.items() if k in ('name', 'rank')}}
        name = d.get('name') or ''
        return {'name': name, 'rank': rank, 'category': d.get('category'), 'rating': d.get('rating'), 'reviews': d.get('reviews'), 'photos': d.get('photos'),
                'keyword_in_name': any(w in name.lower() for w in words) if words else None, 'site': _site_kind(d.get('website')), 'claimed': d.get('claimed')}
    top = [row_of(x, x.get('rank')) for x in comps if not x.get('target')][:3]
    me = row_of(mine or {'name': b['name']}, pt.get('rank'))
    me['name'] = b['name']
    gaps = []
    lead = top[0] if top else None
    if lead:
        if lead['reviews'] is not None and me['reviews'] is not None and lead['reviews'] > me['reviews']:
            gaps.append(f"The #{lead['rank']} listing has {lead['reviews']:,} reviews and you have {me['reviews']:,}. Earning more reviews is the most direct way to close that gap.")
        if lead['rating'] is not None and me['rating'] is not None and lead['rating'] - me['rating'] >= 0.2:
            gaps.append(f"Their rating is {lead['rating']} against your {me['rating']}. Replying to reviews and asking happy customers to rate you helps.")
        if lead['category'] and me['category'] and lead['category'].lower() != me['category'].lower():
            gaps.append(f"Their main category is “{lead['category']}” and yours is “{me['category']}”. Check yours matches how customers search.")
        if lead['keyword_in_name'] and not me['keyword_in_name']:
            gaps.append('Their business name contains the search words and yours does not. Only use your real, registered business name, but note it gives them an edge.')
        if lead['photos'] is not None and me['photos'] is not None and lead['photos'] > me['photos'] * 1.3:
            gaps.append(f"They have {lead['photos']} photos and you have {me['photos']}. Add recent job photos to your profile.")
        if lead['site'] == 'inner page' and me['site'] == 'homepage':
            gaps.append('Their profile links to a dedicated location or service page, yours to the homepage. A page built for this area can help.')
    if not gaps:
        gaps.append('Nothing stands out in the details we have for this spot.' if top else 'No competitor details were returned for this spot.')
    missing = [] if not (mine is None) else ['Your own listing was not found in any spot, so your side of the comparison is limited.']
    return handler.respond({'spot': {'row': row, 'col': col, 'rank': pt.get('rank')}, 'you': me, 'leaders': top, 'gaps': gaps, 'notes': missing, 'sample': sample,
                            'unavailable': ['Review velocity (needs repeated scans)', 'Citation and backlink strength']})


def _revenue_key(aid, bid):
    return f'revenue:{aid}:{bid}'


def revenue_meter(points, cfg, cells=None):
    """Translate grid coverage into missed enquiries and dollars. Top-3 spots win the call, 4-10 win about half, the rest none."""
    ok = [p for p in points if p.get('status') not in ('pending', 'error')]
    if not ok:
        return None
    w = lambda p: (cells.get((p.get('row'), p.get('col'))) or {}).get('pop', 0) if cells else 1
    weights = [w(p) for p in ok]
    if not sum(weights):
        weights = [1] * len(ok)
    total = sum(weights)
    lost = sum(wt * (0 if (p.get('rank') or 99) <= 3 else 0.5 if (p.get('rank') or 99) <= 10 else 1) for wt, p in zip(weights, ok)) / total
    invisible = sum(wt for wt, p in zip(weights, ok) if (p.get('rank') or 99) > 10) / total
    leads = cfg['monthly_leads']
    missed = leads * lost
    lo, hi = round(missed * 0.75), round(missed * 1.25)
    value = cfg['job_value'] * cfg['close_rate'] / 100
    return {'invisible_pct': round(invisible * 100), 'weak_pct': round(lost * 100), 'missed_low': lo, 'missed_high': max(hi, lo), 'revenue_low': round(lo * value), 'revenue_high': round(max(hi, lo) * value),
            'job_value': cfg['job_value'], 'close_rate': cfg['close_rate'], 'monthly_leads': leads, 'weighted_by_people': bool(cells)}


def revenue_get(handler, c, account, query):
    bid = (query.get('business_id') or [''])[0]
    return handler.respond({'config': _get(c, _revenue_key(account['id'], bid))})


def revenue_save(handler, c, account, data):
    aid = account['id']
    b = c.execute('SELECT id FROM businesses WHERE id=? AND account_id=?', (data.get('business_id'), aid)).fetchone()
    if not b:
        return handler.respond({'error': 'Location not found.'}, 404)
    if data.get('show') is False:
        _put(c, _revenue_key(aid, b['id']), None)
        c.commit()
        return handler.respond({'ok': True})
    try:
        cfg = {'job_value': float(data.get('job_value')), 'close_rate': float(data.get('close_rate')), 'monthly_leads': float(data.get('monthly_leads'))}
    except (TypeError, ValueError):
        raise ValueError('Enter numbers for job value, close rate and monthly enquiries.')
    if not (1 <= cfg['job_value'] <= 10_000_000) or not (1 <= cfg['close_rate'] <= 100) or not (1 <= cfg['monthly_leads'] <= 100_000):
        raise ValueError('Job value must be 1 or more, close rate 1 to 100 percent, and monthly enquiries 1 or more.')
    _put(c, _revenue_key(aid, b['id']), cfg)
    c.commit()
    return handler.respond({'ok': True})


_POSTAL = re.compile(r'\b([A-Za-z]\d[A-Za-z])[ -]?(\d[A-Za-z]\d)\b|\b(\d{5})(?:-\d{4})?\b')


def _area_of(address):
    """(city, postal prefix) from a listing address such as '12 Main St, Toronto, ON M5V 1A1'."""
    if not address:
        return None, None
    m = _POSTAL.search(address)
    postal = (m.group(1).upper() if m and m.group(1) else m.group(3) if m else None)
    parts = [x.strip() for x in str(address).split(',') if x.strip()]
    city = None
    for part in reversed(parts[:-1] if len(parts) > 1 else parts):
        cleaned = _POSTAL.sub('', part).strip()
        if cleaned and not re.fullmatch(r'[A-Z]{2}', cleaned) and not cleaned.isdigit() and not re.match(r'^\d', cleaned):
            city = cleaned
            break
    return city, postal


def radius_plan(handler, c, account, query):
    aid = account['id']
    q = lambda k: (query.get(k) or [''])[0]
    b = c.execute('SELECT id, name FROM businesses WHERE id=? AND account_id=?', (q('business_id'), aid)).fetchone()
    sc = _latest_scan(c, aid, q('business_id'), q('keyword'), q('platform')) if b else None
    if not sc:
        return handler.respond({'error': 'Scan not found.'}, 404)
    pts = [p for p in json.loads(sc['results']) if p.get('status') not in ('pending', 'error')]
    size = sc['size']
    mid = (size - 1) / 2
    ring = lambda p: max(abs(p['row'] - mid), abs(p['col'] - mid)) if p.get('row') is not None else 0
    outer = max((ring(p) for p in pts), default=0)
    keyword = q('keyword')
    cells = density.for_points(c, pts, size, sc['spacing'] or SPACING_KM, fetch=True)
    groups = {}
    for p in pts:
        rank = p.get('rank') or 99
        if rank <= 3 or ring(p) < max(1, outer - 0.01 if size <= 3 else outer - 1):
            continue
        tally = {}
        for x in p.get('competitors') or []:
            city, postal = _area_of(x.get('address'))
            if city or postal:
                tally[(city, postal)] = tally.get((city, postal), 0) + 1
        area = max(tally, key=tally.get) if tally else None
        if area:
            label = ' '.join(v for v in (area[0], area[1]) if v)
        else:
            ns = 'north' if p['row'] < mid else 'south' if p['row'] > mid else ''
            ew = 'west' if p['col'] < mid else 'east' if p['col'] > mid else ''
            label = f"{ns}{'-' if ns and ew else ''}{ew} edge of your grid"
        g = groups.setdefault(label, {'area': label, 'city': area[0] if area else None, 'postal': area[1] if area else None, 'spots': 0, 'worst': 0, 'not_found': 0, 'from_addresses': bool(area)})
        g['spots'] += 1
        cell = (cells or {}).get((p['row'], p['col']))
        if cell:
            g['people'] = g.get('people', 0) + cell['pop']
            g['homes'] = g.get('homes', 0) + cell['homes']
        g['worst'] = max(g['worst'], 99 if not p.get('rank') else p['rank'])
        g['not_found'] += 0 if p.get('rank') else 1
    plan = []
    plan_homes_max = max((g.get('homes', 0) for g in groups.values()), default=0)
    for g in sorted(groups.values(), key=lambda g: (-g.get('homes', 0), -g['spots'], -g['not_found'], -g['worst'])):
        a = g['area']
        g['worst'] = None if g['worst'] == 99 else g['worst']
        g['priority'] = 'High' if g['not_found'] >= 1 and g['spots'] >= 2 else 'Medium' if g['not_found'] or g['spots'] >= 2 else 'Low'
        if cells and g.get('homes') is not None and plan_homes_max and g['homes'] >= 0.6 * plan_homes_max:
            g['priority'] = 'High'
        g['tasks'] = [f'Build or expand a page on your website for “{keyword}” in {a}, with local details, photos and a short FAQ.' if g['from_addresses'] else f'Build a service-area page for the {a} and name the suburbs and postal codes you serve there.',
                      f'Link to that page from your homepage, your main service page and the nearest area page you already rank for.',
                      f'Publish a Google Business Profile post about a recent {keyword} job in {a}.',
                      f'Ask your next two customers from {a} for a review that mentions the service and the area.']
        plan.append(g)
    return handler.respond({'business': b['name'], 'keyword': keyword, 'scanned': sc['created'], 'sample': sc['mode'] != 'live', 'grid': {'size': size, 'points': [{'row': p.get('row'), 'col': p.get('col'), 'rank': p.get('rank')} for p in pts]}, 'outer_spots': sum(1 for p in pts if ring(p) >= outer), 'plan': plan[:12],
                            'note': 'Areas come from the addresses of businesses listed at each weak spot.' if any(g['from_addresses'] for g in plan) else 'Real scans name the suburb and postal code of each weak spot. Sample scans show the side of the grid instead.'})


def density_view(handler, c, account, query):
    srv = _srv(handler)
    aid = account['id']
    q = lambda k: (query.get(k) or [''])[0]
    b = c.execute('SELECT id, name, lat, lng FROM businesses WHERE id=? AND account_id=?', (q('business_id'), aid)).fetchone()
    sc = _latest_scan(c, aid, q('business_id'), q('keyword'), q('platform')) if b else None
    if not sc:
        return handler.respond({'error': 'Scan not found.'}, 404)
    pts = json.loads(sc['results'])
    cells = density.for_points(c, pts, sc['size'], sc['spacing'] or SPACING_KM)
    if not cells:
        return handler.respond({'error': 'Population data is not available right now. Nothing was charged; try again in a few minutes.'}, 503)
    me = density.reach(pts, cells)
    spots = [{'row': p['row'], 'col': p['col'], 'rank': p.get('rank'), **cells[(p['row'], p['col'])]} for p in pts if (p.get('row'), p.get('col')) in cells and p.get('status') not in ('pending', 'error')]
    densest = sorted(spots, key=lambda x: -x['pop'])[:5]
    untapped = [x for x in sorted(spots, key=lambda x: -x['pop']) if (x['rank'] or 99) > 3][:5]
    trend = []
    for r in c.execute("SELECT created, results, mode FROM scans WHERE account_id=? AND business_id=? AND keyword=? AND platform=? AND size=? AND status IN ('complete','partial') AND ABS(center_lat-?)<0.0002 AND ABS(center_lng-?)<0.0002 ORDER BY created DESC LIMIT 20",
                       (aid, b['id'], q('keyword'), q('platform') or 'google_maps', sc['size'], sc['center_lat'], sc['center_lng'])).fetchall():
        rr = density.reach(json.loads(r['results']), cells)
        trend.append({'created': r['created'], 'pct_top3': rr['pct_top3'], 'homes_top3': rr['homes_top3']})
    trend.reverse()
    best = density.best_window(c, sc['center_lat'] if sc['center_lat'] is not None else b['lat'], sc['center_lng'] if sc['center_lng'] is not None else b['lng'], sc['size'], sc['spacing'] or SPACING_KM, srv.grid)
    return handler.respond({'size': sc['size'], 'reach': me, 'spots': spots, 'densest': densest, 'untapped': untapped, 'trend': trend, 'suggestion': best, 'sample': sc['mode'] != 'live',
                            'people_per_home': density.PEOPLE_PER_HOME, 'source': 'WorldPop 100 m population estimates (2025). Homes are an estimate: people divided by %s.' % density.PEOPLE_PER_HOME})


def review_velocity(handler, c, account, query):
    """Review gains per listing between scans of one series. Needs scans that recorded review counts (Google Maps scans from 12/27)."""
    aid = account['id']
    q = lambda k: (query.get(k) or [''])[0]
    b = c.execute('SELECT id, name FROM businesses WHERE id=? AND account_id=?', (q('business_id'), aid)).fetchone()
    if not b:
        return handler.respond({'error': 'Location not found.'}, 404)
    rows = c.execute("SELECT created, results, mode FROM scans WHERE account_id=? AND business_id=? AND keyword=? AND platform=? AND status IN ('complete','partial') ORDER BY created LIMIT 40",
                     (aid, b['id'], q('keyword'), q('platform') or 'google_maps')).fetchall()
    series = {}
    for r in rows:
        seen = {}
        for p in json.loads(r['results']):
            for x in p.get('competitors') or []:
                if x.get('reviews') is None or not x.get('name'):
                    continue
                key = (b['name'], True) if x.get('target') else (x['name'], False)
                seen[key] = max(seen.get(key, 0), int(x['reviews']))
        for (name, mine), n in seen.items():
            series.setdefault((name, mine), []).append((r['created'], n))
    out = []
    for (name, mine), pts in series.items():
        if len(pts) < 2:
            continue
        t0 = dt.datetime.fromisoformat(pts[0][0]); t1 = dt.datetime.fromisoformat(pts[-1][0])
        days = max((t1 - t0).total_seconds() / 86400, 0.01)
        gain = pts[-1][1] - pts[0][1]
        per30 = gain / days * 30
        biggest = max((pts[i + 1][1] - pts[i][1] for i in range(len(pts) - 1)), default=0)
        flag = None
        if gain >= 30 and per30 >= 30:
            flag = 'Unusually fast: 30 or more new reviews in a month can look unnatural and may be filtered out.'
        elif gain < 0:
            flag = 'Reviews dropped. Google may have removed some.'
        out.append({'name': name, 'you': mine, 'first': pts[0][1], 'last': pts[-1][1], 'gain': gain, 'days': round(days, 1), 'per_30_days': round(per30, 1), 'biggest_jump': biggest, 'flag': flag, 'series': [n for _, n in pts]})
    out.sort(key=lambda x: (not x['you'], -x['per_30_days']))
    return handler.respond({'listings': out[:12], 'scans': len(rows), 'sample': any(r['mode'] != 'live' for r in rows)})


# ---------------------------------------------------------------- Prospecting map

def _score_prospect(x, niche):
    """Weak-profile signals for a listing ranking on pages 2-3 (rank 11+). More points means an easier pitch."""
    why, score = [], 0
    rank = x.get('rank') or 0
    if rank >= 11:
        score += 2; why.append(f"Ranks #{rank}, on page {1 + (rank - 1) // 10} of the results, so most local customers never see it.")
    if x.get('claimed') is False:
        score += 3; why.append('The Google profile looks unclaimed, so nobody is managing it.')
    if not x.get('website'):
        score += 2; why.append('No website is linked to the profile, which costs trust and clicks.')
    rev = x.get('reviews')
    if rev is not None and rev >= 15 and rank >= 11:
        score += 2; why.append(f'It already has {rev} reviews, so the business is real and active but under-ranked.')
    elif rev is not None and rev < 10:
        score += 1; why.append(f'Only {rev} reviews: a review campaign would help quickly.')
    if x.get('rating') is not None and x['rating'] < 4.2:
        score += 1; why.append(f"Rating is {x['rating']}. Replying to reviews and asking happy customers for new ones would lift it.")
    words = [w for w in re.findall(r'[a-z]+', niche.lower()) if len(w) >= 4]
    cat = (x.get('category') or '').lower()
    if words and cat and not any(w[:5] in cat for w in words):
        score += 1; why.append(f"Main category is “{x['category']}”, which does not obviously match “{niche}”.")
    return score, why


def prospects(handler, c, account, data):
    srv = _srv(handler)
    aid = account['id']
    niche = srv.text_field(data, 'niche', 3, 80)
    b = c.execute('SELECT * FROM businesses WHERE id=? AND account_id=?', (data.get('business_id'), aid)).fetchone()
    if not b:
        return handler.respond({'error': 'Pick a saved location to search around.'}, 404)
    units = srv.scan_units('google_maps', 1)
    admin = srv.is_admin(account['email'])
    live = bool(srv.live_allowed(account) and srv.platform_ready('google_maps', account) and provider.configured() and not verification.gate(c, account, admin))
    now = dt.datetime.now(dt.timezone.utc).isoformat()
    if live:
        if not admin:
            left = srv.credit_status(c, account, _month_credits(c, aid))['left']
            if units > left:
                return handler.respond({'error': f'A prospecting search uses {units} credits and you have {left:,} left. Buy credits first. Nothing was charged.'}, 402)
            blocked = extras.check_scan_allowed(handler, c, account, 'google_maps', 1)
            if blocked:
                return handler.respond({'error': blocked}, 429)
        point = {'row': 0, 'col': 0, 'lat': b['lat'], 'lng': b['lng']}
        try:
            res = provider.lookup_google_maps(point, niche, '', 40)
        except provider.ProviderError as e:
            return handler.respond({'error': e.message + ' Nothing was charged.'}, 502)
        comps = res['competitors']
        sid = secrets.token_hex(16)
        row = {**point, 'rank': None, 'competitors': comps, 'status': 'complete'}
        c.execute('INSERT INTO scans(id,account_id,business_id,created,keyword,size,spacing,credits,mode,results,status,center_lat,center_lng,platform,cost) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                  (sid, aid, b['id'], now, 'Prospecting: ' + niche, 1, 0.0, units, 'live', json.dumps([row]), 'complete', b['lat'], b['lng'], 'google_maps', res.get('cost') or 0))
        c.commit()
        charged = units
    else:
        h = lambda n: int(hashlib.sha256((niche + str(n)).encode()).hexdigest()[:6], 16)
        comps = [{'name': f'Sample {niche.title()} {chr(65 + i % 26)}{i // 26 or ""}', 'rank': i + 1, 'address': f'{100 + i} Sample St, {b["address"].split(",")[-1].strip() or "Sample City"}',
                  'rating': round(3.4 + (h(i) % 16) / 10, 1), 'reviews': h(i + 7) % 90, 'category': niche.title() if i % 4 else 'Service establishment',
                  'claimed': h(i + 3) % 5 != 0, 'website': None if h(i + 5) % 4 == 0 else 'https://example.test'} for i in range(30)]
        charged = 0
    out = []
    mine = (b['name'] or '').lower()
    for x in comps:
        if (x.get('name') or '').lower() == mine or not x.get('name'):
            continue
        score, why = _score_prospect(x, niche)
        if score >= 3:
            out.append({'name': x['name'], 'rank': x.get('rank'), 'address': x.get('address'), 'rating': x.get('rating'), 'reviews': x.get('reviews'), 'category': x.get('category'),
                        'website': x.get('website'), 'phone': x.get('phone'), 'claimed': x.get('claimed'), 'score': score, 'why': why})
    out.sort(key=lambda x: (-x['score'], x['rank'] or 999))
    return handler.respond({'niche': niche, 'around': b['name'], 'address': b['address'], 'searched': len(comps), 'prospects': out[:40], 'sample': not live, 'credits_charged': charged,
                            'note': 'Details such as claimed status, reviews and website are only returned for the top 40 listings.' if live else 'Sample listings: real prospecting needs real scans, which open to customers later.'})


def _gbp_profile(c, aid, b):
    gbp = {'name': b['name'], 'address': b['address'], 'phone': None, 'hours': None, 'website': None}
    for r in c.execute("SELECT results FROM scans WHERE account_id=? AND business_id=? AND status IN ('complete','partial') ORDER BY created DESC LIMIT 15", (aid, b['id'])).fetchall():
        hit = next((x for p in json.loads(r['results']) for x in (p.get('competitors') or []) if x.get('target') and (x.get('phone') or x.get('website') or x.get('hours'))), None)
        if hit:
            gbp.update({k: hit.get(k) or gbp[k] for k in ('phone', 'hours', 'website')})
            gbp['address'] = hit.get('address') or gbp['address']
            break
    return gbp


def _nap_store(c, aid, bid, website, res, share=None):
    key = f'nap:{aid}:{bid}'
    old = _get(c, key)
    cur = [x['item'] for x in res['checks'] if x['status'] == 'mismatch']
    prev = old.get('mismatches') if old else None
    _put(c, key, {'checked': dt.datetime.now(dt.timezone.utc).isoformat(), 'website': website, 'mismatches': cur, 'new': [x for x in cur if x not in (prev or [])] if prev is not None else [],
                  'checks': [{k: x[k] for k in ('item', 'status', 'message')} for x in res['checks']], 'share': (old or {}).get('share', True) if share is None else bool(share)})


def auto_nap(c, aid, b):
    """Re-run the website check after a real scan (at most every 6 hours per business). Free; failures are ignored."""
    old = _get(c, f'nap:{aid}:{b["id"]}')
    if old and dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(old['checked']) < dt.timedelta(hours=6):
        return
    gbp = _gbp_profile(c, aid, b)
    site = (old or {}).get('website') or gbp['website']
    if not site:
        return
    try:
        _nap_store(c, aid, b['id'], site, nap.check(site, gbp))
        c.commit()
    except nap.FetchError:
        pass


def nap_check(handler, c, account, data):
    srv = _srv(handler)
    aid = account['id']
    b = c.execute('SELECT * FROM businesses WHERE id=? AND account_id=?', (data.get('business_id'), aid)).fetchone()
    if not b:
        return handler.respond({'error': 'Location not found.'}, 404)
    day = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%d')
    ukey = f'napuse:{aid}:{day}'
    used = (_get(c, ukey) or {}).get('n', 0)
    if used >= 30 and not srv.is_admin(account['email']):
        return handler.respond({'error': 'You have run 30 website checks today. Try again tomorrow.'}, 429)
    gbp = _gbp_profile(c, aid, b)
    for k in ('phone', 'address'):
        v = data.get(k)
        if isinstance(v, str) and v.strip():
            gbp[k] = v.strip()[:200]
    site = data.get('website') if isinstance(data.get('website'), str) and data.get('website').strip() else gbp['website']
    if not site:
        return handler.respond({'error': 'Enter the business website address to check. None is saved from its Google profile yet.', 'need_website': True}, 400)
    site = site.strip()
    if not re.match(r'^https?://', site, re.I):
        site = 'https://' + site
    try:
        res = nap.check(site, gbp)
    except nap.FetchError as e:
        return handler.respond({'error': str(e)}, 400)
    _put(c, ukey, {'n': used + 1})
    _nap_store(c, aid, b['id'], site, res, data.get('share', True))
    c.commit()
    bad = sum(1 for x in res['checks'] if x['status'] == 'mismatch')
    return handler.respond({'business': b['name'], 'website': site, 'gbp': {'phone': gbp['phone'], 'address': gbp['address'], 'has_hours': bool(gbp['hours'])}, 'pages': res['pages'], 'checks': res['checks'], 'mismatches': bad,
                            'sample': False, 'note': 'Free: no credits used. Only the home page and a contact page are read, so details that only appear elsewhere or in images may be missed.'})


def prospect_nap(handler, c, account, data):
    aid = account['id']
    day = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%d')
    ukey = f'napuse:{aid}:{day}'
    used = (_get(c, ukey) or {}).get('n', 0)
    if used >= 30 and not _srv(handler).is_admin(account['email']):
        return handler.respond({'error': 'You have run 30 website checks today. Try again tomorrow.'}, 429)
    site = data.get('website')
    if not isinstance(site, str) or not site.strip():
        return handler.respond({'error': 'This business has no website to check, which is itself worth raising with them.'}, 400)
    gbp = {k: (data.get(k) if isinstance(data.get(k), str) else None) for k in ('name', 'address', 'phone')}
    try:
        res = nap.check(site.strip(), {**gbp, 'hours': None})
    except nap.FetchError as e:
        return handler.respond({'error': str(e)}, 400)
    _put(c, ukey, {'n': used + 1})
    c.commit()
    return handler.respond({'checks': [{k: x[k] for k in ('item', 'status', 'message')} for x in res['checks'] if x['status'] != 'cannot_compare'], 'pages': res['pages']})


# ---------------------------------------------------------------- Google Search Console (free, read-only, dormant until configured)

def _gsc_guard(handler):
    import google_gsc
    if not google_gsc.configured():
        handler.respond({'configured': False, 'error': 'Search Console is not switched on yet.'}, 503)
        return None
    return google_gsc


def _gsc_site(c, aid, bid):
    row = c.execute('SELECT results FROM serp_cache WHERE key=?', (f'gscsite:{aid}:{bid}',)).fetchone()
    try:
        return json.loads(row['results']).get('site') if row else None
    except Exception:
        return None


def gsc_status(handler, c, account, qs):
    import google_gsc
    aid = account['id']
    if not google_gsc.configured():
        return handler.respond({'configured': False, 'connected': False})
    connected = bool(google_gsc._get(c, 'gscconn:' + aid))
    out = {'configured': True, 'connected': connected, 'site': None, 'sites': []}
    bid = (qs.get('business_id') or [''])[0]
    if bid:
        out['site'] = _gsc_site(c, aid, bid)
    if connected:
        try:
            out['sites'] = google_gsc.sites(c, aid)
        except google_gsc.GscError as e:
            out['error'] = str(e)
    handler.respond(out)


def gsc_connect(handler, c, account, data):
    g = _gsc_guard(handler)
    if g:
        handler.respond({'url': g.begin(c, account['id'])})


def gsc_disconnect(handler, c, account, data):
    import google_gsc
    google_gsc.disconnect(c, account['id'])
    for r in c.execute('SELECT key FROM serp_cache WHERE key LIKE ?', (f"gscsite:{account['id']}:%",)).fetchall():
        c.execute('DELETE FROM serp_cache WHERE key=?', (r['key'],))
    c.commit()
    handler.respond({'ok': True})


def gsc_pick_site(handler, c, account, data):
    g = _gsc_guard(handler)
    if not g:
        return
    srv = _srv(handler)
    b = c.execute('SELECT * FROM businesses WHERE id=? AND account_id=?', (data.get('business_id'), account['id'])).fetchone()
    if not b:
        return handler.respond({'error': 'Location not found.'}, 404)
    site = str(data.get('site') or '')
    try:
        if site not in [s['site'] for s in g.sites(c, account['id'])]:
            return handler.respond({'error': 'That site is not in your Search Console.'}, 400)
    except g.GscError as e:
        return handler.respond({'error': str(e)}, 502)
    g._put(c, f"gscsite:{account['id']}:{b['id']}", {'site': site})
    c.commit()
    handler.respond({'ok': True, 'site': site})


def gsc_ideas(handler, c, account, qs):
    g = _gsc_guard(handler)
    if not g:
        return
    aid = account['id']
    bid = (qs.get('business_id') or [''])[0]
    site = _gsc_site(c, aid, bid)
    if not site:
        return handler.respond({'error': 'Pick the Search Console site for this location first.'}, 400)
    have = [r['keyword'] for r in c.execute('SELECT DISTINCT keyword FROM scans WHERE account_id=? AND business_id=?', (aid, bid)).fetchall()]
    try:
        handler.respond({'site': site, 'ideas': g.keyword_ideas(c, aid, site, have)})
    except g.GscError as e:
        handler.respond({'error': str(e)}, 502)


def gsc_pages(handler, c, account, qs):
    """Check whether pages about the given areas are getting seen on Google (feeds the radius-expansion plan)."""
    g = _gsc_guard(handler)
    if not g:
        return
    aid = account['id']
    bid = (qs.get('business_id') or [''])[0]
    site = _gsc_site(c, aid, bid)
    if not site:
        return handler.respond({'error': 'Pick the Search Console site for this location first.'}, 400)
    areas = [a for a in (qs.get('area') or [''])[0].split(',') if a.strip()][:6]
    try:
        handler.respond({'site': site, 'area': areas, 'pages': g.pages_for_area(c, aid, site, [w for a in areas for w in a.replace('-', ' ').split()])})
    except g.GscError as e:
        handler.respond({'error': str(e)}, 502)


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
    elif path in ('/api/agency/xray', '/api/agency/radius-plan', '/api/agency/revenue', '/api/agency/density', '/api/agency/reviews'):
        from urllib.parse import parse_qs, urlparse
        {'/api/agency/xray': xray, '/api/agency/radius-plan': radius_plan, '/api/agency/revenue': revenue_get, '/api/agency/density': density_view, '/api/agency/reviews': review_velocity}[path](handler, c, account, parse_qs(urlparse(handler.path).query))
    elif path in ('/api/agency/gsc', '/api/agency/gsc/ideas', '/api/agency/gsc/pages'):
        from urllib.parse import parse_qs, urlparse
        {'/api/agency/gsc': gsc_status, '/api/agency/gsc/ideas': gsc_ideas, '/api/agency/gsc/pages': gsc_pages}[path](handler, c, account, parse_qs(urlparse(handler.path).query))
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
              '/api/agency/revenue': revenue_save, '/api/agency/prospects': prospects, '/api/agency/nap': nap_check, '/api/agency/gsc/connect': gsc_connect, '/api/agency/gsc/disconnect': gsc_disconnect, '/api/agency/gsc/site': gsc_pick_site, '/api/agency/prospect-nap': prospect_nap, '/api/agency/alerts/mute': lambda h, c, a, d: mute(h, c, a, d, True), '/api/agency/alerts/unmute': lambda h, c, a, d: mute(h, c, a, d, False)}
    fn = routes.get(path)
    if not fn:
        return None
    fn(handler, c, account, data)
    return True

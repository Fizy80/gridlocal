"""Keyword rank tracker: where a website ranks in Google's normal results and in the local pack for each tracked keyword,
checked weekly (and on demand) from the business location. One live Google search per keyword (about $0.008 at depth 30).
Stored in serp_cache: rt:<aid>:<bid> (settings) and rth:<aid>:<bid> (last 26 checks). Charges ORGANIC_CREDITS per keyword
that returned a result, recorded as one hidden-style 'Rank tracker' row in scans so usage, margin and caps see it."""
import concurrent.futures
import datetime as dt
import hashlib
import json
import re
import secrets
import time

import extras
import provider
import verification

ORGANIC_CREDITS = 8        # per keyword check: cost about $0.008, so about 40% margin at Starter credit value
DEPTH = 30                 # three pages of results; each extra page of 10 costs about $0.002
LIMITS = {'starter': 10, 'growth': 40, 'agency': 150}
HISTORY = 26
WEEK = 7
MAX_PER_RUN = 40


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


def clean_domain(text):
    t = str(text or '').strip().lower()
    t = re.sub(r'^https?://', '', t).split('/')[0].split('?')[0].split(':')[0]
    t = re.sub(r'^www\.', '', t)
    return t if re.fullmatch(r'[a-z0-9.-]+\.[a-z]{2,}', t) else ''


def _norm(s):
    return re.sub(r'[^a-z0-9]+', ' ', str(s or '').lower()).strip()


def parse_organic(task, result, domain, name):
    """Position of the website among ordinary results (1 = first result) and of the business in the local pack (1-3)."""
    organic, pack, url, pack_n = None, None, None, 0
    for item in (result or {}).get('items') or []:
        if not isinstance(item, dict):
            continue
        kind = item.get('type')
        if kind == 'organic' and organic is None and domain:
            d = clean_domain(item.get('domain') or item.get('url'))
            if d and (d == domain or d.endswith('.' + domain)):
                pos = item.get('rank_group')
                organic = pos if isinstance(pos, int) and pos >= 1 else None
                url = item.get('url')
        elif kind == 'local_pack' and pack is None:
            pack_n += 1
            same_name = name and _norm(item.get('title')) and (_norm(name) in _norm(item.get('title')) or _norm(item.get('title')) in _norm(name))
            d = clean_domain(item.get('domain') or item.get('url'))
            if same_name or (domain and d and (d == domain or d.endswith('.' + domain))):
                pack = pack_n
    return {'organic': organic, 'pack': pack, 'url': url, 'cost': provider.cost_of(task), 'depth': DEPTH}


def lookup(keyword, lat, lng, domain, name):
    task, result = provider.post('/v3/serp/google/organic/live/advanced',
                                 {'keyword': keyword, 'location_coordinate': f'{lat},{lng},{provider.AIO_RADIUS}',
                                  'language_code': 'en', 'device': 'desktop', 'depth': DEPTH}, 40)
    return parse_organic(task, result, domain, name)


def sample_check(keyword, week):
    """Labelled sample numbers that drift a little week to week, for accounts without real lookups yet."""
    h = lambda s: int(hashlib.sha256((keyword + s).encode()).hexdigest()[:8], 16)
    base = 3 + h('o') % 30
    organic = max(1, base + (h('w%d' % week) % 5) - 2) if h('x') % 9 else None
    pack = (1 + h('p') % 5) if h('y') % 3 else None
    if pack and pack > 3:
        pack = None
    return {'organic': organic, 'pack': pack, 'url': None, 'cost': 0.0, 'depth': DEPTH, 'sample': True}


def limit_for(srv, account):
    return 10 ** 6 if srv.is_admin(account['email']) else LIMITS.get(account['plan'], 0)


def allowed(srv, account):
    return bool(srv.is_admin(account['email']) or account['plan'] in LIMITS)


def _month_credits(c, aid):
    month = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m')
    return c.execute('SELECT COALESCE(SUM(credits),0) FROM scans WHERE account_id=? AND created LIKE ?', (aid, month + '%')).fetchone()[0]


def _settings(c, aid, bid):
    return _get(c, f'rt:{aid}:{bid}') or {'domain': '', 'keywords': [], 'active': True, 'next_run': None, 'last_run': None}


def _view(c, srv, account, b):
    aid = account['id']
    s = _settings(c, aid, b['id'])
    hist = _get(c, f'rth:{aid}:{b["id"]}') or []
    live = _live_ok(c, srv, account, b)
    return {'business': {'id': b['id'], 'name': b['name']}, 'settings': s, 'history': hist, 'limit': limit_for(srv, account) if limit_for(srv, account) < 10 ** 6 else None,
            'credits_per_keyword': ORGANIC_CREDITS, 'live': live, 'weekly_credits': round(len(s['keywords']) * ORGANIC_CREDITS * 52 / 12),
            'default_domain': _site_of(c, aid, b)}


def _site_of(c, aid, b):
    for r in c.execute("SELECT results FROM scans WHERE account_id=? AND business_id=? AND status IN ('complete','partial') ORDER BY created DESC LIMIT 10", (aid, b['id'])).fetchall():
        try:
            for p in json.loads(r['results']):
                for x in p.get('competitors') or []:
                    if x.get('target') and x.get('website'):
                        return clean_domain(x['website'])
        except Exception:
            pass
    return ''


def _live_ok(c, srv, account, b):
    return bool(srv.live_allowed(account) and provider.configured() and not verification.gate(c, account, srv.is_admin(account['email'])))


def overview(handler, c, account, path):
    srv = _srv(handler)
    if not allowed(srv, account):
        return handler.respond({'error': 'The rank tracker is included with every paid plan.'}, 403)
    from urllib.parse import urlparse, parse_qs
    q = parse_qs(urlparse(handler.path).query)
    businesses = [dict(r) for r in c.execute('SELECT * FROM businesses WHERE account_id=? ORDER BY rowid', (account['id'],)).fetchall()]
    want = (q.get('business_id') or [''])[0] or (businesses[0]['id'] if businesses else '')
    b = next((x for x in businesses if x['id'] == want), None)
    return handler.respond({'businesses': [{'id': x['id'], 'name': x['name']} for x in businesses], 'tracker': _view(c, srv, account, b) if b else None})


def save(handler, c, account, data):
    srv = _srv(handler)
    if not allowed(srv, account):
        return handler.respond({'error': 'The rank tracker is included with every paid plan.'}, 403)
    aid = account['id']
    b = c.execute('SELECT * FROM businesses WHERE id=? AND account_id=?', (data.get('business_id'), aid)).fetchone()
    if not b:
        return handler.respond({'error': 'Location not found.'}, 404)
    raw = data.get('keywords')
    if isinstance(raw, str):
        raw = raw.splitlines()
    if not isinstance(raw, list):
        raise ValueError('Enter the keywords to track, one per line.')
    seen, words = set(), []
    for w in raw:
        w = re.sub(r'\s+', ' ', str(w or '')).strip()[:100]
        if len(w) >= 2 and w.lower() not in seen:
            seen.add(w.lower()); words.append(w)
    lim = limit_for(srv, account)
    if len(words) > lim:
        return handler.respond({'error': f'Your plan tracks up to {lim} keywords per location. Remove some or upgrade.'}, 403)
    domain = clean_domain(data.get('domain'))
    if data.get('domain') and not domain:
        raise ValueError('Enter the website as a domain, for example example.com.')
    old = _settings(c, aid, b['id'])
    prior = {k['keyword'].lower(): k['id'] for k in old['keywords']}
    s = {'domain': domain, 'keywords': [{'id': prior.get(w.lower()) or secrets.token_hex(4), 'keyword': w} for w in words],
         'active': bool(data.get('active', True)), 'last_run': old.get('last_run'),
         'next_run': old.get('next_run') or (dt.date.today().isoformat() if words else None)}
    _put(c, f'rt:{aid}:{b["id"]}', s)
    _put(c, f'rtidx:{aid}', sorted(set((_get(c, f'rtidx:{aid}') or []) + [b['id']])))
    c.commit()
    return handler.respond(_view(c, srv, account, b))


def run_check(c, srv, account, b, budget=40):
    """Check every tracked keyword of one location now. Returns (message, check dict or None)."""
    aid = account['id']
    s = _settings(c, aid, b['id'])
    kws = s['keywords'][:MAX_PER_RUN]
    if not kws:
        return 'Add keywords first.', None
    now = dt.datetime.now(dt.timezone.utc)
    admin = srv.is_admin(account['email'])
    live = _live_ok(c, srv, account, b)
    results, cost, ok_n = {}, 0.0, 0
    if live:
        if not admin:
            left = srv.credit_status(c, account, _month_credits(c, aid))['left']
            if len(kws) * ORGANIC_CREDITS > left:
                return f'A check of {len(kws)} keywords needs {len(kws) * ORGANIC_CREDITS:,} credits and you have {left:,} left. Nothing was charged.', None
            blocked = extras.check_scan_allowed(None, c, account, 'google_maps', len(kws))
            if blocked:
                return blocked, None
        deadline = time.time() + budget
        def one(k):
            if time.time() > deadline:
                return k['id'], None, 'skipped'
            try:
                return k['id'], lookup(k['keyword'], b['lat'], b['lng'], s.get('domain', ''), b['name']), ''
            except provider.ProviderError as e:
                return k['id'], None, e.message
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            for kid, r, err in pool.map(one, kws):
                if r:
                    results[kid] = r; cost += r.get('cost') or 0; ok_n += 1
                else:
                    results[kid] = {'error': err or 'failed'}
        if ok_n == 0:
            first = next((v['error'] for v in results.values() if v.get('error')), 'The lookup failed.')
            return first + ' Nothing was charged.', None
        credits = ok_n * ORGANIC_CREDITS
        sid = secrets.token_hex(16)
        row = [{'row': 0, 'col': 0, 'lat': b['lat'], 'lng': b['lng'], 'rank': None, 'competitors': [], 'status': 'complete'}]
        c.execute('INSERT INTO scans(id,account_id,business_id,created,keyword,size,spacing,credits,mode,results,status,center_lat,center_lng,platform,cost) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                  (sid, aid, b['id'], now.isoformat(), f'Rank tracker: {ok_n} keywords', 1, 0.0, credits, 'live', json.dumps(row), 'complete', b['lat'], b['lng'], 'google_maps', cost))
    else:
        week = now.isocalendar()[1]
        for k in kws:
            results[k['id']] = sample_check(k['keyword'], week)
        credits = 0
    check = {'at': now.isoformat(), 'mode': 'live' if live else 'sample', 'credits': credits, 'results': {k: {f: v.get(f) for f in ('organic', 'pack', 'url', 'error', 'sample') if f in v} for k, v in results.items()}}
    hist = [check] + (_get(c, f'rth:{aid}:{b["id"]}') or [])
    _put(c, f'rth:{aid}:{b["id"]}', hist[:HISTORY])
    s['last_run'] = now.isoformat()
    s['next_run'] = (dt.date.today() + dt.timedelta(days=WEEK)).isoformat()
    _put(c, f'rt:{aid}:{b["id"]}', s)
    c.commit()
    return ('Checked %d keywords' % len(kws)) + (' (real Google results).' if live else ' (sample data: real lookups open with a live plan).'), check


def run_now(handler, c, account, data):
    srv = _srv(handler)
    if not allowed(srv, account):
        return handler.respond({'error': 'The rank tracker is included with every paid plan.'}, 403)
    b = c.execute('SELECT * FROM businesses WHERE id=? AND account_id=?', (data.get('business_id'), account['id'])).fetchone()
    if not b:
        return handler.respond({'error': 'Location not found.'}, 404)
    msg, check = run_check(c, srv, account, b, 40)
    out = _view(c, srv, account, b)
    out['message'] = msg
    return handler.respond(out, 200 if check else 402)


def cron(handler, c, budget=15):
    """Daily tick: check every location whose weekly check is due, within the time budget. Due ones left over run next tick."""
    srv = _srv(handler)
    deadline = time.time() + budget
    today = dt.date.today().isoformat()
    done = 0
    for row in c.execute("SELECT key FROM serp_cache WHERE key LIKE 'rt:%'").fetchall():
        if time.time() > deadline - 8:
            break
        _, aid, bid = row['key'].split(':', 2)
        s = _get(c, row['key']) or {}
        if not s.get('active') or not s.get('keywords') or (s.get('next_run') or today) > today:
            continue
        acct = c.execute('SELECT * FROM accounts WHERE id=?', (aid,)).fetchone()
        b = c.execute('SELECT * FROM businesses WHERE id=? AND account_id=?', (bid, aid)).fetchone()
        if not acct or not b or not allowed(srv, acct):
            continue
        try:
            msg, check = run_check(c, srv, acct, b, max(6, deadline - time.time() - 4))
        except Exception:
            continue
        if not check:   # paused by credits or caps: try again next week rather than every day
            s['next_run'] = (dt.date.today() + dt.timedelta(days=WEEK)).isoformat()
            s['last_note'] = msg
            _put(c, row['key'], s); c.commit()
        done += 1
    return done

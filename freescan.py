"""Free live 7x7 Google Maps check for a visitor (about $0.10 of provider cost each).

Off until the owner switches it on in Admin > Go-live. Limits, all checked before any paid lookup:
- one free check per email address, ever
- one per network (hashed address, never stored raw) per 24 hours
- a global daily cap (default 20, about $2)
- never while two scans are already running
The scan belongs to a hidden system account, is addressed by a random token, and is read through public routes only.
Stored in serp_cache: freescan:config, freescan:day:<date>, freeemail:<sha>, freenet:<sha>:<date>, freetoken:<token>.
"""
import datetime as dt
import hashlib
import json
import os
import re
import secrets
import time

import extras

SYSTEM_EMAIL = 'free-check@system.invalid'
DEFAULT_CAP = 20
GRID = 7
RADIUS_KM = 3.0
EMAIL_RE = re.compile(r'^[^@\s]{1,64}@[^@\s]{1,200}\.[A-Za-z]{2,}$')
THROWAWAY = {'mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com', 'yopmail.com', 'trashmail.com', 'sharklasers.com', 'getnada.com'}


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


def config(c):
    cfg = _get(c, 'freescan:config') or {}
    cap = cfg.get('daily_cap')
    return {'enabled': bool(cfg.get('enabled')), 'daily_cap': cap if isinstance(cap, int) and 0 <= cap <= 500 else DEFAULT_CAP}


def _today():
    return time.strftime('%Y-%m-%d', time.gmtime())


def _salt():
    return os.environ.get('TOKEN_ENCRYPTION_KEY') or os.environ.get('GOOGLE_CLIENT_SECRET') or 'gridlocal-free-check'


def _hash(kind, value):
    return hashlib.sha256((_salt() + '|' + kind + '|' + value).encode()).hexdigest()[:40]


def _network(handler):
    fwd = handler.headers.get('X-Forwarded-For', '') or handler.headers.get('X-Real-IP', '')
    ip = fwd.split(',')[0].strip() or (handler.client_address[0] if getattr(handler, 'client_address', None) else '')
    return _hash('net', ip or 'unknown')


def used_today(c):
    row = c.execute('SELECT results FROM serp_cache WHERE key=?', ('freescan:day:' + _today(),)).fetchone()
    try:
        return int(row['results']) if row else 0
    except Exception:
        return 0


def public_config(handler, c):
    srv = _srv(handler)
    cfg = config(c)
    live = cfg['enabled'] and used_today(c) < cfg['daily_cap'] and srv.provider.configured()
    return handler.respond({'enabled': live, 'closed_today': cfg['enabled'] and used_today(c) >= cfg['daily_cap']})


def _system_account(c, srv):
    row = c.execute('SELECT id FROM accounts WHERE email=?', (SYSTEM_EMAIL,)).fetchone()
    if row:
        return row['id']
    aid = secrets.token_hex(16)
    c.execute('INSERT INTO accounts(id,email,password,name,plan) VALUES (?,?,?,?,?)', (aid, SYSTEM_EMAIL, srv.password_hash(secrets.token_hex(24)), 'Free checks', 'none'))
    return aid


def _count(c, key):
    c.execute("INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET results=CAST(CAST(serp_cache.results AS INTEGER)+1 AS TEXT)", (key, time.time(), '1'))


def start_with(handler, c, data):
    srv = _srv(handler)
    cfg = config(c)
    if not cfg['enabled'] or not srv.provider.configured():
        return handler.respond({'error': 'The free check is not open right now.'}, 503)
    email = (data.get('email') or '').strip().lower() if isinstance(data.get('email'), str) else ''
    if not EMAIL_RE.match(email) or email.split('@')[1] in THROWAWAY:
        raise ValueError('Enter a real email address so we can send your result link.')
    keyword = srv.text_field(data, 'keyword', 2, 120)
    name, address = srv.text_field(data, 'name'), srv.text_field(data, 'address')
    try:
        lat, lng = float(data.get('lat')), float(data.get('lng'))
    except (TypeError, ValueError):
        raise ValueError('Pick your business from the suggestions so we can find it on the map.')
    place = data.get('place_id')
    if not isinstance(place, str) or not place or len(place) > 256 or not -85 <= lat <= 85 or not -180 <= lng <= 180:
        raise ValueError('Pick your business from the suggestions so we can find it on the map.')
    if used_today(c) >= cfg['daily_cap']:
        return handler.respond({'error': 'Today\'s free checks are used up. Please try again tomorrow, or choose a plan.'}, 429)
    ehash, nkey = _hash('email', email), 'freenet:%s:%s' % (_network(handler), _today())
    if c.execute('SELECT 1 FROM serp_cache WHERE key=?', ('freeemail:' + ehash,)).fetchone():
        return handler.respond({'error': 'That email has already used its free check. Choose a plan to keep going.'}, 429)
    if c.execute('SELECT 1 FROM serp_cache WHERE key=?', (nkey,)).fetchone():
        return handler.respond({'error': 'A free check was already run from your network today. Try again tomorrow, or choose a plan.'}, 429)
    if c.execute("SELECT COUNT(*) FROM scans WHERE status='running' AND created>?", (srv.running_cutoff(),)).fetchone()[0] >= 2:
        return handler.respond({'error': 'We are busy right now. Please try again in a minute.'}, 429)
    aid = _system_account(c, srv)
    bid, sid, token = secrets.token_hex(16), secrets.token_hex(16), secrets.token_urlsafe(18)
    c.execute('INSERT INTO businesses VALUES (?,?,?,?,?,?,?)', (bid, aid, name[:200], address[:200], lat, lng, place))
    b = c.execute('SELECT * FROM businesses WHERE id=?', (bid,)).fetchone()
    size, spacing, lat, lng = srv.scan_config({'size': GRID, 'radius': RADIUS_KM}, b)
    points = [{**p, 'status': 'pending', 'rank': None, 'competitors': []} for p in srv.grid(lat, lng, size, spacing)]
    created = dt.datetime.now(dt.timezone.utc).isoformat()
    c.execute('INSERT INTO scans(id,account_id,business_id,created,keyword,size,spacing,credits,mode,results,status,center_lat,center_lng,platform) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
              (sid, aid, bid, created, keyword, size, spacing, 0, 'live', json.dumps(points), 'running', lat, lng, 'google_maps'))
    _put(c, 'freeemail:' + ehash, {'at': created, 'token': token})
    _put(c, nkey, 1)
    _put(c, 'freetoken:' + token, {'sid': sid, 'created': created, 'email': email})
    _count(c, 'freescan:day:' + _today())
    _count(c, 'track:%s:free_scan_start' % _today())
    c.commit()
    srv.start_background(sid)
    return handler.respond({'token': token}, 201)


def _scan_for(c, token):
    rec = _get(c, 'freetoken:' + token) if re.fullmatch(r'[A-Za-z0-9_-]{10,40}', token or '') else None
    if not rec:
        return None, None
    row = c.execute('SELECT s.*, b.name AS business_name, b.address AS business_address FROM scans s JOIN businesses b ON b.id=s.business_id WHERE s.id=?', (rec['sid'],)).fetchone()
    return rec, row


def view(handler, c, token):
    srv = _srv(handler)
    rec, row = _scan_for(c, token)
    if not row:
        return handler.respond({'error': 'This result link is not available.'}, 404)
    pts = json.loads(row['results'])
    done = sum(1 for p in pts if p.get('status') in ('complete', 'failed'))
    out = {'status': row['status'], 'business': row['business_name'], 'address': row['business_address'], 'keyword': row['keyword'],
           'done': done, 'total': len(pts), 'size': row['size']}
    if row['status'] == 'complete' or done == len(pts):
        m = srv.metrics(pts)
        out.update({'complete': True, 'metrics': {'average': m['average'], 'top3': m['top3'], 'found': m['found'], 'total': m['total']},
                    'points': [{'lat': p.get('lat'), 'lng': p.get('lng'), 'rank': p.get('rank'), 'status': p.get('status')} for p in pts],
                    'rivals': _rivals(pts)})
        if not rec.get('finished'):
            rec['finished'] = True
            _put(c, 'freetoken:' + token, rec)
            _count(c, 'track:%s:free_scan_done' % _today())
            c.commit()
    return handler.respond(out)


def _rivals(pts):
    """The businesses that show up most often in the top 3 across the grid, so the visitor sees who is beating them."""
    seen = {}
    for p in pts:
        for comp in (p.get('competitors') or []):
            nm = comp.get('name')
            if nm and not comp.get('target') and isinstance(comp.get('rank'), int) and comp['rank'] <= 3:
                seen[nm] = seen.get(nm, 0) + 1
    return [{'name': k, 'spots': v} for k, v in sorted(seen.items(), key=lambda kv: -kv[1])[:3]]


def advance(handler, token):
    """Public: moves the visitor's own scan forward (the browser polls this, like the signed-in app does)."""
    srv = _srv(handler)
    with srv.connect() as c:
        rec, row = _scan_for(c, token)
    if not row:
        return handler.respond({'error': 'This result link is not available.'}, 404)
    srv.advance_scan(rec['sid'])
    with srv.connect() as c:
        return view(handler, c, token)


def admin_state(c):
    cfg = config(c)
    prefix = 'track:%s:' % _today()
    def n(ev):
        row = c.execute('SELECT results FROM serp_cache WHERE key=?', (prefix + ev,)).fetchone()
        return int(row['results']) if row else 0
    return {**cfg, 'used_today': used_today(c), 'started_today': n('free_scan_start'), 'finished_today': n('free_scan_done'),
            'cost_each': 0.098, 'max_cost_today': round(cfg['daily_cap'] * 0.098, 2)}


def set_config(c, data):
    cur = config(c)
    if 'enabled' in data:
        cur['enabled'] = bool(data['enabled'])
    if 'daily_cap' in data:
        cap = data['daily_cap']
        if not isinstance(cap, int) or isinstance(cap, bool) or not 0 <= cap <= 500:
            raise ValueError('The daily cap is a whole number from 0 to 500.')
        cur['daily_cap'] = cap
    _put(c, 'freescan:config', cur)
    c.commit()
    return admin_state(c)

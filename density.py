"""People and homes around each grid spot, from WorldPop's free 100 m population grid (api.worldpop.org v3).

One /batch request returns every cell of a grid, so a 7x7 scan costs one call. Results are cached in serp_cache
(dens:<hash>) because population barely changes. Homes are an estimate: people divided by an average household size.
No Gridlocal credits are used and no paid provider is called. Optional env WORLDPOP_API_KEY raises WorldPop's daily limit.
"""
import hashlib
import json
import math
import os
import time
import urllib.error
import urllib.request

API = os.environ.get('WORLDPOP_API_URL', 'https://api.worldpop.org/v3')
YEAR = 2025
PEOPLE_PER_HOME = 2.5     # rough average household size; labelled as an estimate everywhere it is shown
MAX_CELLS = 1000          # WorldPop's batch limit


def _key(lat, lng, size, spacing):
    return 'dens:' + hashlib.sha256(f'{round(lat, 5)}:{round(lng, 5)}:{size}:{round(spacing, 3)}:{YEAR}'.encode()).hexdigest()[:24]


def _cell(lat, lng, spacing):
    half = spacing / 2
    dlat = half / 111.32
    dlng = half / (111.32 * max(0.05, math.cos(math.radians(lat))))
    return [[lng - dlng, lat - dlat], [lng + dlng, lat - dlat], [lng + dlng, lat + dlat], [lng - dlng, lat + dlat], [lng - dlng, lat - dlat]]


def _fetch(cells, spacing):
    """cells: [(id, lat, lng)] -> {id: people}. Raises ValueError with a short reason on failure."""
    if not cells or len(cells) > MAX_CELLS:
        raise ValueError('Too many areas for one lookup.')
    body = json.dumps({'year': YEAR, 'features': {'type': 'FeatureCollection', 'features': [
        {'type': 'Feature', 'id': i, 'properties': {}, 'geometry': {'type': 'Polygon', 'coordinates': [_cell(la, ln, spacing)]}} for i, la, ln in cells]}}).encode()
    headers = {'Content-Type': 'application/json', 'User-Agent': 'gridlocal'}
    if os.environ.get('WORLDPOP_API_KEY'):
        headers['X-API-Key'] = os.environ['WORLDPOP_API_KEY']
    try:
        with urllib.request.urlopen(urllib.request.Request(API + '/batch', data=body, headers=headers), timeout=20) as r:
            data = json.loads(r.read())
    except urllib.error.HTTPError as e:
        raise ValueError('The population data service is busy right now. Try again later.' if e.code == 429 else 'The population data service refused the request.')
    except Exception:
        raise ValueError('The population data service could not be reached.')
    return {str(f['id']): float(f.get('total_population') or 0) for f in data.get('features') or [] if 'id' in f}


def _get(c, key):
    row = c.execute('SELECT results FROM serp_cache WHERE key=?', (key,)).fetchone()
    try:
        return json.loads(row['results']) if row else None
    except Exception:
        return None


def for_points(c, points, size, spacing, fetch=True):
    """{(row, col): {'pop', 'homes'}} for a scan's grid points, from cache or WorldPop. None if unavailable."""
    pts = [p for p in points if p.get('row') is not None and p.get('lat') is not None]
    if not pts:
        return None
    key = _key(sum(p['lat'] for p in pts) / len(pts), sum(p['lng'] for p in pts) / len(pts), size, spacing)
    cached = _get(c, key)
    if cached is None and fetch:
        try:
            got = _fetch([(f"{p['row']},{p['col']}", p['lat'], p['lng']) for p in pts], spacing)
        except ValueError:
            return None
        cached = {k: round(v) for k, v in got.items()}
        c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET created=excluded.created, results=excluded.results', (key, time.time(), json.dumps(cached)))
        c.commit()
    if cached is None:
        return None
    out = {}
    for k, v in cached.items():
        r, col = k.split(',')
        out[(int(r), int(col))] = {'pop': v, 'homes': round(v / PEOPLE_PER_HOME)}
    return out


def reach(points, cells):
    """People and homes where the business is in the top 3 (and top 10), against everyone in the grid."""
    tot = top3 = top10 = 0
    th = t3h = t10h = 0
    for p in points:
        if p.get('status') in ('pending', 'error') or p.get('row') is None:
            continue
        cell = cells.get((p['row'], p['col']))
        if not cell:
            continue
        r = p.get('rank') or 99
        tot += cell['pop']; th += cell['homes']
        if r <= 3:
            top3 += cell['pop']; t3h += cell['homes']
        if r <= 10:
            top10 += cell['pop']; t10h += cell['homes']
    pct = lambda a, b: round(100 * a / b) if b else None
    return {'people': tot, 'homes': th, 'people_top3': top3, 'homes_top3': t3h, 'people_top10': top10, 'homes_top10': t10h,
            'pct_top3': pct(top3, tot), 'pct_top10': pct(top10, tot)}


def best_window(c, lat, lng, size, spacing, gridfn):
    """Look at a wider field around the business and find the size x size window holding the most people."""
    span = size + 8
    if span * span > MAX_CELLS:
        span = size + 4
    field = gridfn(lat, lng, span, spacing)
    key = _key(lat, lng, span, spacing)
    cached = _get(c, key)
    if cached is None:
        try:
            got = _fetch([(f"{p['row']},{p['col']}", p['lat'], p['lng']) for p in field], spacing)
        except ValueError as e:
            return {'error': str(e)}
        cached = {k: round(v) for k, v in got.items()}
        c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET created=excluded.created, results=excluded.results', (key, time.time(), json.dumps(cached)))
        c.commit()
    pop = {tuple(map(int, k.split(','))): v for k, v in cached.items()}
    offset = (span - size) // 2
    best = None
    cur = sum(pop.get((r + offset, cc + offset), 0) for r in range(size) for cc in range(size))
    for r0 in range(span - size + 1):
        for c0 in range(span - size + 1):
            total = sum(pop.get((r0 + r, c0 + cc), 0) for r in range(size) for cc in range(size))
            if best is None or total > best[0]:
                best = (total, r0, c0)
    total, r0, c0 = best
    middle = {(p['row'], p['col']): p for p in field}[(r0 + (size - 1) // 2, c0 + (size - 1) // 2)] if size % 2 else None
    if middle is None:
        a, b = {(p['row'], p['col']): p for p in field}[(r0 + size // 2 - 1, c0 + size // 2 - 1)], {(p['row'], p['col']): p for p in field}[(r0 + size // 2, c0 + size // 2)]
        center_lat, center_lng = (a['lat'] + b['lat']) / 2, (a['lng'] + b['lng']) / 2
    else:
        center_lat, center_lng = middle['lat'], middle['lng']
    gain = round(100 * (total - cur) / cur) if cur else None
    return {'lat': round(center_lat, 6), 'lng': round(center_lng, 6), 'people': total, 'homes': round(total / PEOPLE_PER_HOME), 'current_people': cur, 'gain_pct': gain,
            'km_moved': round(math.hypot((r0 + (size - 1) / 2 - (span - 1) / 2), (c0 + (size - 1) / 2 - (span - 1) / 2)) * spacing, 1), 'size': size, 'spacing': spacing}

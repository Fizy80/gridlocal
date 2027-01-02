"""Free review tools for visitors. The review-link generator runs entirely in the browser (no cost). The Review Checker does ONE
Google Maps lookup (about $0.002) at the business location for a keyword and compares its rating and review count with the
businesses ranking above it. No account and no email. Off until the owner switches it on in Admin > Go-live. Limits: 3 checks per
network per day and a daily cap (default 50, about $0.10). Counters live in serp_cache (revnet:<hash>:<date>, revday:<date>)."""
import json
import re
import time

import extras
import freescan

NET_LIMIT = 3


def _srv(handler=None):
    return extras._server(handler)


def _counter(c, key):
    row = c.execute('SELECT results FROM serp_cache WHERE key=?', (key,)).fetchone()
    try:
        return int(row['results']) if row else 0
    except Exception:
        return 0


def public_config(handler, c):
    srv = _srv(handler)
    cfg = freescan.config(c)
    on = cfg['review_enabled'] and srv.provider.configured() and _counter(c, 'revday:' + freescan._today()) < cfg['review_cap']
    return handler.respond({'enabled': bool(on)})


def check(handler, c, data):
    srv = _srv(handler)
    cfg = freescan.config(c)
    if not cfg['review_enabled'] or not srv.provider.configured():
        return handler.respond({'error': 'The review check is not open right now.'}, 503)
    keyword = srv.text_field(data, 'keyword', 2, 120)
    name = srv.text_field(data, 'name')
    try:
        lat, lng = float(data.get('lat')), float(data.get('lng'))
    except (TypeError, ValueError):
        raise ValueError('Pick your business from the suggestions so we can find it on the map.')
    place = data.get('place_id')
    if not isinstance(place, str) or not place or len(place) > 256 or not -85 <= lat <= 85 or not -180 <= lng <= 180:
        raise ValueError('Pick your business from the suggestions so we can find it on the map.')
    day = freescan._today()
    if _counter(c, 'revday:' + day) >= cfg['review_cap']:
        return handler.respond({'error': 'Today\'s free review checks are used up. Please try again tomorrow.'}, 429)
    nkey = 'revnet:%s:%s' % (freescan._network(handler), day)
    if _counter(c, nkey) >= NET_LIMIT:
        return handler.respond({'error': 'You have used today\'s free review checks. Try again tomorrow.'}, 429)
    freescan._count(c, nkey)
    freescan._count(c, 'revday:' + day)
    freescan._count(c, 'track:%s:review_check_run' % day)
    c.commit()
    try:
        res = srv.provider.lookup_google_maps({'row': 0, 'col': 0, 'lat': lat, 'lng': lng}, keyword, place, 10)
    except srv.provider.ProviderError as e:
        return handler.respond({'error': e.message}, 502)
    comps = res.get('competitors') or []
    me = next((x for x in comps if x.get('target')), None)
    rivals = [x for x in comps if not x.get('target')][:5]
    top3 = [x for x in comps if not x.get('target') and isinstance(x.get('reviews'), int) and x.get('rank', 99) <= 3]
    med = sorted(x['reviews'] for x in top3)[len(top3) // 2] if top3 else None
    out = {'business': name, 'keyword': keyword, 'found': bool(me), 'rank': me.get('rank') if me else None,
           'rating': me.get('rating') if me else None, 'reviews': me.get('reviews') if me else None,
           'rivals': [{'name': x.get('name'), 'rank': x.get('rank'), 'rating': x.get('rating'), 'reviews': x.get('reviews')} for x in rivals],
           'top3_median_reviews': med}
    if me and isinstance(me.get('reviews'), int) and med is not None:
        out['reviews_to_match'] = max(0, med - me['reviews'])
    return handler.respond(out)

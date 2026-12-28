"""DataForSEO adapters: Google Maps, Google AI Mode and Google AI Overviews. Credentials stay server-side and are never logged or returned."""
import base64
import json
import os
import re
import socket
import urllib.error
import urllib.request

ENDPOINT = os.environ.get('DATAFORSEO_ENDPOINT', 'https://api.dataforseo.com')
ZOOM = 15
AIO_RADIUS = 200   # metres around each grid point, for the organic search that carries the AI Overview
ANSWER_CHARS = 400


class ProviderError(RuntimeError):
    """A lookup that failed. `message` is safe to show customers (it never names the provider). `fatal` means every
    other lookup would fail the same way, so the scan stops instead of spending the rest of its points."""

    def __init__(self, kind, message, fatal=False, detail=''):
        super().__init__(message)
        self.kind, self.message, self.fatal, self.detail = kind, message, fatal, str(detail or '')[:160]


def configured():
    return bool(os.environ.get('DATAFORSEO_LOGIN') and os.environ.get('DATAFORSEO_PASSWORD'))


def error_for(http_status, code, text=''):
    code = code if isinstance(code, int) else 0
    if http_status == 401 or code in (40100, 40104):
        return ProviderError('auth', 'The data provider rejected the account sign-in. Check the API login and password.', True, text)
    if code == 40207:
        return ProviderError('auth', 'The data provider only accepts requests from approved IP addresses. Turn off the IP allow-list for the account.', True, text)
    if http_status == 402 or code in (40200, 40210):
        return ProviderError('balance', 'The data provider account is out of credit. Add funds, then run the scan again.', True, text)
    if code == 40201:
        return ProviderError('balance', 'The data provider paused the account. Contact their support, then run the scan again.', True, text)
    if code == 40203:
        return ProviderError('balance', 'The data provider account reached its spending limit. Raise the limit, then run the scan again.', True, text)
    if code in (40202, 40209):
        return ProviderError('rate', 'The data provider is limiting requests right now. Run the scan again in a minute.', False, text)
    if code in (40107, 50401, 50402) or http_status == 504:
        return ProviderError('timeout', 'The lookup timed out. It may still have been billed.', False, text)
    if code in (40501, 40503, 40505, 40507):
        return ProviderError('unsupported', 'This search is not supported for this platform or location.', False, text)
    return ProviderError('failed', f'The lookup failed (error {code or http_status}).', False, text)


def request(path, task, timeout):
    """Send one live task and return the decoded reply. No automatic retries: a timeout may still have been billed."""
    if not configured():
        raise ProviderError('config', 'Live lookups are not connected for this platform.', True)
    token = base64.b64encode((os.environ['DATAFORSEO_LOGIN'] + ':' + os.environ['DATAFORSEO_PASSWORD']).encode()).decode()
    request = urllib.request.Request(ENDPOINT + path, data=json.dumps([task]).encode(),
                                     headers={'Authorization': 'Basic ' + token, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            payload = json.load(response)
    except urllib.error.HTTPError as e:
        body = {}
        try:
            body = json.load(e)
        except Exception:
            pass
        body = body if isinstance(body, dict) else {}
        raise error_for(e.code, body.get('status_code'), body.get('status_message')) from None
    except (TimeoutError, socket.timeout):
        raise ProviderError('timeout', 'The lookup timed out. It may still have been billed.') from None
    except urllib.error.URLError as e:
        if isinstance(e.reason, (TimeoutError, socket.timeout)):
            raise ProviderError('timeout', 'The lookup timed out. It may still have been billed.') from None
        raise ProviderError('network', 'The data provider could not be reached.') from None
    except ValueError:
        raise ProviderError('failed', 'The data provider sent an unreadable reply.') from None
    return payload


def post(path, task, timeout):
    """One live lookup. Returns (task, first result or None)."""
    return unwrap(request(path, task, timeout))


def unwrap(payload):
    """A 'no search results' answer is a valid, empty result and not an error."""
    if not isinstance(payload, dict):
        raise ProviderError('failed', 'The data provider sent an unreadable reply.')
    tasks = payload.get('tasks') or []
    task = tasks[0] if tasks and isinstance(tasks[0], dict) else {}
    code = task.get('status_code', payload.get('status_code'))
    if code == 40102:
        return task, None
    if code != 20000:
        raise error_for(200, code, task.get('status_message') or payload.get('status_message'))
    result = task.get('result') or []
    return task, (result[0] if result and isinstance(result[0], dict) else None)


def cost_of(task):
    try:
        return float(task.get('cost') or 0)
    except (TypeError, ValueError):
        return 0.0


def _hours(item):
    try:
        table = ((item.get('work_hours') or {}).get('work_hours') or {}).get('timetable') or {}
        out = {}
        for day, slots in table.items():
            if slots:
                o, c = slots[0]['open'], slots[0]['close']
                out[day[:3]] = '%02d:%02d-%02d:%02d' % (o['hour'], o['minute'], c['hour'], c['minute'])
            else:
                out[day[:3]] = 'closed'
        return out
    except Exception:
        return {}


def _profile(item, target=False):
    """Listing details that already come back with every Maps result, kept for the top results so agencies can see why a rival outranks them."""
    rating = item.get('rating') if isinstance(item.get('rating'), dict) else {}
    out = {'category': item.get('category'), 'more_categories': (item.get('additional_categories') or [])[:4], 'rating': rating.get('value'),
           'reviews': rating.get('votes_count'), 'photos': item.get('total_photos'), 'claimed': item.get('is_claimed'), 'website': item.get('url'), 'phone': item.get('phone'),
           'hours': _hours(item) if target else None}
    return {k: v for k, v in out.items() if v not in (None, [], '')}


def parse_maps(task, result, place_id, profile_top=10):
    """Google Maps. The exact listing is matched by Google place ID (ChIJ...) or, when that is what was saved, by feature ID (0x...:0x...)."""
    competitors = []
    rank = None
    for item in (result or {}).get('items') or []:
        if not isinstance(item, dict) or item.get('type') != 'maps_search':
            continue
        position = item.get('rank_group')
        if not isinstance(position, int) or position < 1:
            continue
        identifier = item.get('feature_id') if place_id.startswith('0x') else item.get('place_id')
        target = bool(place_id) and str(identifier or '') == place_id
        competitors.append({'name': item.get('title') or 'Unnamed listing', 'rank': position, 'target': target,
                            'place_id': item.get('place_id'), 'feature_id': item.get('feature_id'),
                            'address': item.get('address'), 'lat': item.get('latitude'), 'lng': item.get('longitude'),
                            **(_profile(item, target) if position <= profile_top or target else {})})
        if target and rank is None:
            rank = position
    return {'rank': rank, 'competitors': competitors, 'cost': cost_of(task), 'status': 'complete', 'depth': 100}


def norm(text):
    return re.sub(r'[^a-z0-9]+', ' ', (text or '').lower()).strip()


def plain(text):
    text = re.sub(r'\s*\[\d+\]\(https?://[^)]*\)', '', text)            # citation markers like [0](url)
    text = re.sub(r'\[([^\]]*)\]\(https?://[^)]*\)', r'\1', text)   # keep link text, drop the URL
    text = re.sub(r'https?://\S+', ' ', text)
    return re.sub(r'\s+', ' ', re.sub(r'[*_#`>|]+', ' ', text)).strip()


def domain_of(url):
    host = re.sub(r'^https?://', '', url or '').split('/')[0].lower()
    return host[4:] if host.startswith('www.') else host


def child_text(node, depth=0):
    """Text of an AI answer element and its nested elements. Paid elements are ads, not the answer."""
    if not isinstance(node, dict) or depth > 4 or str(node.get('type', '')).startswith('ai_overview_paid'):
        return ''
    own = node.get('markdown') if isinstance(node.get('markdown'), str) else node.get('text')
    if isinstance(own, str) and own.strip():
        return own
    return ' '.join(filter(None, (child_text(c, depth + 1) for c in node.get('items') or [])))


def references_of(node, out, depth=0):
    if not isinstance(node, dict) or depth > 4 or str(node.get('type', '')).startswith('ai_overview_paid'):
        return
    out.extend(r for r in node.get('references') or [] if isinstance(r, dict))
    for child in node.get('items') or []:
        references_of(child, out, depth + 1)


def parse_ai(task, result, business):
    """AI Mode and AI Overviews. The provider returns the AI answer and the sources it cites, not a ranked list of
    businesses, so each point records whether the business is named in the answer (`mentioned`) and no position."""
    blocks = [i for i in (result or {}).get('items') or [] if isinstance(i, dict) and i.get('type') == 'ai_overview']
    text = ' '.join(child_text(b) for b in blocks)
    refs = []
    for block in blocks:
        references_of(block, refs)
    answer = plain(text)
    name = norm(business['name'])
    in_text = len(name) >= 4 and f' {name} ' in f' {norm(answer)} '
    in_sources = len(name) >= 4 and any(f' {name} ' in f' {norm((r.get("title") or "") + " " + (r.get("source") or ""))} ' for r in refs)
    sources = []
    for ref in refs:
        label = domain_of(ref.get('domain') or ref.get('url') or '') or ref.get('source')
        if label and label not in sources:
            sources.append(label)
    return {'rank': None, 'competitors': [], 'cost': cost_of(task), 'status': 'complete', 'depth': 0, 'answer_only': True,
            'mentioned': bool(in_text or in_sources), 'sources': sources[:6],
            'answer': answer[:ANSWER_CHARS] or 'Google did not show an AI answer for this search at this location.'}


def lookup_google_maps(point, keyword, place_id, profile_top=10):
    # search_this_area=False: with True the provider returns only listings inside the ~1 km map window around the point
    # (often 0-3 businesses), so a service-area business shows as not found. False gives the full ranked list for that location.
    task, result = post('/v3/serp/google/maps/live/advanced',
                        {'keyword': keyword, 'location_coordinate': f'{point["lat"]},{point["lng"]},{ZOOM}z',
                         'language_code': 'en', 'device': 'desktop', 'depth': 100,
                         'search_places': False, 'search_this_area': False}, 30)
    return parse_maps(task, result, place_id)


lookup = lookup_google_maps


def lookup_ai_mode(point, keyword, business):
    task, result = post('/v3/serp/google/ai_mode/live/advanced',
                        {'keyword': keyword, 'location_coordinate': f'{point["lat"]},{point["lng"]},{ZOOM}z',
                         'language_code': 'en', 'device': 'desktop'}, 45)
    return parse_ai(task, result, business)


def lookup_ai_overviews(point, keyword, business):
    """AI Overviews come back inside an ordinary Google search for the keyword, located to the grid point."""
    task, result = post('/v3/serp/google/organic/live/advanced',
                        {'keyword': keyword, 'location_coordinate': f'{point["lat"]},{point["lng"]},{AIO_RADIUS}',
                         'language_code': 'en', 'device': 'desktop', 'depth': 10, 'load_async_ai_overview': True}, 45)
    return parse_ai(task, result, business)


# ---- keyword search volume ----
VOLUME_PATH = '/v3/keywords_data/google_ads/search_volume/live'
COUNTRY_CODES = {'canada': (2124, 'Canada'), 'united states': (2840, 'the United States'), 'usa': (2840, 'the United States'),
                 'us': (2840, 'the United States'), 'united kingdom': (2826, 'the United Kingdom'), 'uk': (2826, 'the United Kingdom'),
                 'australia': (2036, 'Australia'), 'ireland': (2372, 'Ireland'), 'new zealand': (2554, 'New Zealand')}


def location_for(address, lat, lng):
    """Where to measure search volume: the country in the business address, or its coordinates when the country is not recognised."""
    last = str(address or '').split(',')[-1].strip().lower()
    if last in COUNTRY_CODES:
        code, name = COUNTRY_CODES[last]
        return {'location_code': code}, name
    return {'location_coordinate': f'{float(lat):.6f},{float(lng):.6f}'}, ''


def unwrap_items(payload):
    """Every result of a task (for tasks that return one result per keyword). A 'no data' answer is an empty list."""
    if not isinstance(payload, dict):
        raise ProviderError('failed', 'The data provider sent an unreadable reply.')
    tasks = payload.get('tasks') or []
    task = tasks[0] if tasks and isinstance(tasks[0], dict) else {}
    code = task.get('status_code', payload.get('status_code'))
    if code == 40102:
        return task, []
    if code != 20000:
        raise error_for(200, code, task.get('status_message') or payload.get('status_message'))
    return task, [item for item in (task.get('result') or []) if isinstance(item, dict)]


def search_volumes(keywords, location):
    """Average monthly Google searches for each keyword. One task covers up to 1000 keywords for one flat price.
    Returns ({keyword: {'v': searches or None, 'c': competition or None}} for every keyword asked, dollars billed)."""
    task = {'keywords': list(keywords), 'language_code': 'en', **location}
    billed, items = unwrap_items(request(VOLUME_PATH, task, 30))
    found = {}
    for item in items:
        word = ' '.join(str(item.get('keyword') or '').lower().split())
        volume = item.get('search_volume')
        competition = item.get('competition')
        found[word] = {'v': volume if isinstance(volume, int) and not isinstance(volume, bool) else None,
                       'c': competition if isinstance(competition, str) else None}
    return {k: found.get(k, {'v': None, 'c': None}) for k in keywords}, cost_of(billed)


# ---- ChatGPT and Gemini (city-level, not a grid): DataForSEO LLM scraper, queued tasks polled across requests ----
LLM_PATHS = {'chatgpt': '/v3/ai_optimization/chat_gpt/llm_scraper', 'gemini': '/v3/ai_optimization/gemini/llm_scraper'}
LLM_TIMEOUT_SECONDS = 600   # give up on a queued run after 10 minutes (priority queue normally answers within 5)


def city_of(address):
    """City from a street address like '12 Main St, Oakville, ON L6H 1A1, Canada'. Empty when it cannot be told."""
    parts = [x.strip() for x in str(address or '').split(',') if x.strip()]
    return parts[-3] if len(parts) >= 4 else (parts[-2] if len(parts) == 3 else '')


def llm_post(platform, keyword, business):
    """Queue one run on the priority queue (answered within about 5 minutes). Returns (task_id, cost)."""
    city = city_of(business.get('address'))
    query = keyword if (not city or city.lower() in keyword.lower()) else f'{keyword} {city}'
    loc, _ = location_for(business.get('address'), business.get('lat') or 0, business.get('lng') or 0)
    task = {'keyword': query, 'language_code': 'en', 'force_web_search': True, 'priority': 2, 'tag': platform}
    task.update({'location_code': loc['location_code']} if 'location_code' in loc else {})
    payload = request(LLM_PATHS[platform] + '/task_post', task, 25)
    t = ((payload or {}).get('tasks') or [{}])[0]
    if t.get('status_code') != 20100 or not t.get('id'):
        raise error_for(200, t.get('status_code'), t.get('status_message'))
    return t['id'], float(t.get('cost') or 0)


def _get_json(path):
    token = base64.b64encode((os.environ['DATAFORSEO_LOGIN'] + ':' + os.environ['DATAFORSEO_PASSWORD']).encode()).decode()
    req = urllib.request.Request(ENDPOINT + path, headers={'Authorization': 'Basic ' + token})
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise error_for(e.code, None, '') from None
    except Exception:
        raise ProviderError('network', 'The data provider could not be reached.') from None


def llm_get(platform, task_id, business):
    """None while the run is still queued; otherwise a scan point with the answer, who it names and its sources."""
    payload = _get_json(LLM_PATHS[platform] + '/task_get/advanced/' + task_id)
    t = ((payload or {}).get('tasks') or [{}])[0]
    code = t.get('status_code')
    res = ((t.get('result')) or [None])[0]
    if code != 20000 or not res:
        if code in (20100, 40601, 40602) or code is None:
            return None
        raise error_for(200, code, t.get('status_message'))
    answer = plain(str(res.get('markdown') or ''))
    name = norm(business['name'])
    brands = [b.get('title') for b in (res.get('brand_entities') or []) if isinstance(b, dict) and b.get('title')]
    for it in res.get('items') or []:
        if isinstance(it, dict) and 'local_business' in str(it.get('type')):
            brands += [e.get('title') for e in (it.get('items') or []) if isinstance(e, dict) and e.get('title')]
    seen, ordered = set(), []
    for b in brands:
        if b not in seen:
            seen.add(b); ordered.append(b)
    rank = next((i + 1 for i, b in enumerate(ordered) if len(name) >= 4 and name in f' {norm(b)} '.replace('  ', ' ')), None)
    in_text = len(name) >= 4 and f' {name} ' in f' {norm(answer)} '
    competitors = [{'name': b, 'rank': i + 1, **({'target': True} if i + 1 == rank else {})} for i, b in enumerate(ordered[:8])]
    sources = []
    for s in res.get('sources') or []:
        label = domain_of(s.get('domain') or s.get('url') or '') if isinstance(s, dict) else ''
        if label and label not in sources:
            sources.append(label)
    return {'rank': rank, 'competitors': competitors, 'cost': cost_of(t), 'status': 'complete', 'mentioned': bool(rank or in_text),
            'sources': sources[:6], 'answer': answer[:ANSWER_CHARS] or 'The assistant gave no answer for this search.'}

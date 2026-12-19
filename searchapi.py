"""SearchApi adapters: Apple Maps, Google Maps and Google AI Mode. The API key stays server-side and is never logged or returned."""
import base64
import json
import math
import os
import re
import socket
import time
import urllib.error
import urllib.parse
import urllib.request

from provider import ProviderError

ENDPOINT = os.environ.get('SEARCHAPI_ENDPOINT', 'https://www.searchapi.io/api/v1/search')
ZOOM = 15
ANSWER_CHARS = 400

def configured():
    return bool(os.environ.get('SEARCHAPI_API_KEY'))

def norm(text):
    return re.sub(r'[^a-z0-9]+', ' ', (text or '').lower()).strip()

def km_between(lat1, lng1, lat2, lng2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2-p1)/2)**2 + math.cos(p1)*math.cos(p2)*math.sin(math.radians(lng2-lng1)/2)**2
    return 6371.0088 * 2 * math.asin(math.sqrt(a))

def is_target(item, business):
    """Apple place IDs differ from Google's, so match by name and, when known, closeness to the saved location."""
    a, b = norm(item.get('name')), norm(business['name'])
    if len(a) < 3 or len(b) < 3 or not (a == b or a in b or b in a):
        return False
    if item.get('lat') is None or item.get('lng') is None:
        return True
    return km_between(item['lat'], item['lng'], business['lat'], business['lng']) <= 1.0

def check_payload(payload):
    if not isinstance(payload, dict):
        raise ProviderError('failed', 'The data provider sent an unreadable reply.')
    if payload.get('error'):
        raise ProviderError('rejected', 'The data provider rejected the lookup. Check the account and its search allowance.', False, payload.get('error'))
    status = (payload.get('search_metadata') or {}).get('status')
    if status and status != 'Success':
        raise ProviderError('failed', 'The data provider did not complete the lookup.', False, status)

def parse_response(payload, business):
    """Apple Maps."""
    check_payload(payload)
    competitors = []
    rank = None
    for item in payload.get('local_results') or []:
        position = item.get('position')
        if not isinstance(position, int) or position < 1:
            continue
        gps = item.get('gps_coordinates') or {}
        entry = {'name': item.get('title') or 'Unnamed listing', 'rank': position, 'target': False,
                 'place_id': item.get('place_id'), 'address': item.get('address'),
                 'lat': gps.get('latitude'), 'lng': gps.get('longitude')}
        entry['target'] = is_target(entry, business)
        if entry['target'] and rank is None:
            rank = position
        competitors.append(entry)
    return {'rank': rank, 'competitors': competitors, 'cost': 0.0, 'status': 'complete', 'depth': len(competitors)}

def parse_google_maps(payload, business):
    """Google Maps. The exact listing is matched by Google place ID (ChIJ…) or, when that is what was saved, by data ID (0x…:0x…)."""
    check_payload(payload)
    place_id = business.get('place_id') or ''
    competitors = []
    rank = None
    for item in payload.get('local_results') or []:
        position = item.get('position')
        if not isinstance(position, int) or position < 1:
            continue
        gps = item.get('gps_coordinates') or {}
        entry = {'name': item.get('title') or 'Unnamed listing', 'rank': position, 'target': False,
                 'place_id': item.get('place_id'), 'feature_id': item.get('data_id'), 'address': item.get('address'),
                 'lat': gps.get('latitude'), 'lng': gps.get('longitude')}
        identifier = entry['feature_id'] if place_id.startswith('0x') else entry['place_id']
        entry['target'] = bool(place_id) and str(identifier or '') == place_id
        if entry['target'] and rank is None:
            rank = position
        competitors.append(entry)
    return {'rank': rank, 'competitors': competitors, 'cost': 0.0, 'status': 'complete', 'depth': len(competitors)}

def coordinate_uule(lat, lng, now=None):
    """Google's coordinate location parameter ('a+' form): base64 of a short text block holding the point in 1e-7 degrees."""
    stamp = int((time.time() if now is None else now) * 1_000_000)
    text = (f'role:1\nproducer:12\nprovenance:6\ntimestamp:{stamp}\nlatlng{{\nlatitude_e7:{round(lat*1e7)}\n'
            f'longitude_e7:{round(lng*1e7)}\n}}\nradius:-1')
    return 'a+' + base64.urlsafe_b64encode(text.encode()).decode().rstrip('=')

def plain_answer(payload):
    text = payload.get('markdown') or ' '.join(str(b.get('answer') or '') for b in payload.get('text_blocks') or [] if isinstance(b, dict))
    text = re.sub(r'\s*\[\d+\]\(https?://[^)]*\)', '', text)            # citation markers like [0](url)
    text = re.sub(r'\[([^\]]*)\]\(https?://[^)]*\)', r'\1', text)   # keep link text, drop the URL
    text = re.sub(r'https?://\S+', ' ', text)
    return re.sub(r'\s+', ' ', re.sub(r'[*_#`>]+', ' ', text)).strip()

def domain_of(link):
    host = urllib.parse.urlparse(link or '').netloc.lower()
    return host[4:] if host.startswith('www.') else host

def parse_ai_mode(payload, business):
    """Google AI Mode. The rank is the business's position in the answer's own local-business list. Being named in
    the answer text without being in that list is recorded as `mentioned` and is not given a rank."""
    check_payload(payload)
    competitors = []
    rank = None
    for index, item in enumerate(payload.get('local_results') or [], 1):
        if not isinstance(item, dict):
            continue
        position = item.get('position') if isinstance(item.get('position'), int) and item.get('position') >= 1 else index
        entry = {'name': item.get('title') or 'Unnamed listing', 'rank': position, 'target': False,
                 'address': item.get('address'), 'lat': None, 'lng': None}
        entry['target'] = is_target(entry, business)
        if entry['target'] and rank is None:
            rank = position
        competitors.append(entry)
    answer = plain_answer(payload)
    name = norm(business['name'])
    mentioned = rank is not None or (len(name) >= 4 and f' {name} ' in f' {norm(answer)} ')
    sources = []
    for ref in payload.get('reference_links') or []:
        label = domain_of(ref.get('link')) or ref.get('source')
        if label and label not in sources:
            sources.append(label)
    return {'rank': rank, 'competitors': competitors, 'cost': 0.0, 'status': 'complete', 'depth': len(competitors),
            'mentioned': mentioned, 'sources': sources[:6], 'answer': answer[:ANSWER_CHARS]}

def request(params, timeout):
    if not configured():
        raise ProviderError('config', 'Live lookups are not connected for this platform.', True)
    http = urllib.request.Request(ENDPOINT + '?' + urllib.parse.urlencode(params),
                                  headers={'Authorization': 'Bearer ' + os.environ['SEARCHAPI_API_KEY']})
    # No automatic retries: a timeout may still have used a search.
    try:
        with urllib.request.urlopen(http, timeout=timeout) as response:
            return json.load(response)
    except urllib.error.HTTPError as e:
        detail = ''
        try:
            body = json.load(e)
            detail = body.get('error') if isinstance(body, dict) else ''
        except Exception:
            pass
        if e.code in (401, 403):
            raise ProviderError('auth', 'The data provider rejected the account sign-in. Check the API key.', True, detail) from None
        if e.code == 402:
            raise ProviderError('balance', 'The data provider account is out of credit. Add funds, then run the scan again.', True, detail) from None
        if e.code == 429 and 'used all' in str(detail).lower():
            raise ProviderError('balance', 'The Apple Maps data provider (SearchApi.io) has used up its searches for the month. Upgrade the SearchApi.io plan, then run the scan again. Failed points are not charged.', True, detail) from None
        if e.code == 429:
            raise ProviderError('rate', 'The data provider refused the lookup: too many requests at once, or the account\'s search allowance is used up.', False, detail) from None
        raise ProviderError('failed', f'The lookup failed (error {e.code}).', False, detail) from None
    except (TimeoutError, socket.timeout):
        raise ProviderError('timeout', 'The lookup timed out. It may still have been billed.') from None
    except urllib.error.URLError as e:
        if isinstance(e.reason, (TimeoutError, socket.timeout)):
            raise ProviderError('timeout', 'The lookup timed out. It may still have been billed.') from None
        raise ProviderError('network', 'The data provider could not be reached.') from None
    except ValueError:
        raise ProviderError('failed', 'The data provider sent an unreadable reply.') from None

def lookup(point, keyword, business):
    """Apple Maps."""
    return parse_response(request({'engine': 'apple_maps', 'q': keyword, 'center': f'{point["lat"]},{point["lng"]}', 'zoom': ZOOM}, 60), business)

def lookup_google_maps(point, keyword, business):
    ll = f'@{point["lat"]},{point["lng"]},{ZOOM}z'
    return parse_google_maps(request({'engine': 'google_maps', 'q': keyword, 'll': ll, 'hl': 'en'}, 45), business)

def lookup_ai_mode(point, keyword, business):
    return parse_ai_mode(request({'engine': 'google_ai_mode', 'q': keyword, 'uule': coordinate_uule(point['lat'], point['lng']), 'hl': 'en'}, 50), business)

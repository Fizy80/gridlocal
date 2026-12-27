"""Google Search Console connection (read-only). Dormant until GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and TOKEN_ENCRYPTION_KEY are set.

The agency connects the Google account that has access to its clients' sites. We keep only an encrypted refresh token and the site
chosen for each location; query and page data is fetched on demand and shown, never stored. Free: no credits, no paid provider.
"""
import base64
import datetime as dt
import hashlib
import hmac
import json
import os
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request

import emailer

SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly'
AUTH_URL = os.environ.get('GOOGLE_AUTH_URL', 'https://accounts.google.com/o/oauth2/v2/auth')
TOKEN_URL = os.environ.get('GOOGLE_TOKEN_URL', 'https://oauth2.googleapis.com/token')
REVOKE_URL = os.environ.get('GOOGLE_REVOKE_URL', 'https://oauth2.googleapis.com/revoke')
API = os.environ.get('GSC_API_BASE', 'https://www.googleapis.com/webmasters/v3')


class GscError(ValueError):
    pass


def configured():
    return all(os.environ.get(k) for k in ('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'TOKEN_ENCRYPTION_KEY'))


def redirect_uri():
    return emailer.site_url() + '/oauth/google/callback'


# Tokens are sealed with a stream cipher built from HMAC-SHA256 plus an HMAC tag (stdlib only; no extra dependency).
def _keys():
    base = hashlib.sha256(os.environ['TOKEN_ENCRYPTION_KEY'].encode()).digest()
    return hmac.new(base, b'enc', 'sha256').digest(), hmac.new(base, b'mac', 'sha256').digest()


def seal(text):
    ek, mk = _keys()
    nonce = secrets.token_bytes(16)
    raw = text.encode()
    stream = b''.join(hmac.new(ek, nonce + i.to_bytes(4, 'big'), 'sha256').digest() for i in range(len(raw) // 32 + 1))
    ct = bytes(a ^ b for a, b in zip(raw, stream))
    return base64.urlsafe_b64encode(nonce + ct + hmac.new(mk, nonce + ct, 'sha256').digest()).decode()


def unseal(blob):
    ek, mk = _keys()
    data = base64.urlsafe_b64decode(blob.encode())
    nonce, ct, tag = data[:16], data[16:-32], data[-32:]
    if not hmac.compare_digest(tag, hmac.new(mk, nonce + ct, 'sha256').digest()):
        raise GscError('The saved Google connection could not be read. Reconnect Search Console.')
    stream = b''.join(hmac.new(ek, nonce + i.to_bytes(4, 'big'), 'sha256').digest() for i in range(len(ct) // 32 + 1))
    return bytes(a ^ b for a, b in zip(ct, stream)).decode()


def _get(c, key):
    row = c.execute('SELECT results FROM serp_cache WHERE key=?', (key,)).fetchone()
    try:
        return json.loads(row['results']) if row else None
    except Exception:
        return None


def _put(c, key, value):
    c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET created=excluded.created, results=excluded.results', (key, time.time(), json.dumps(value)))


def _post_form(url, data):
    req = urllib.request.Request(url, data=urllib.parse.urlencode(data).encode(), headers={'Content-Type': 'application/x-www-form-urlencoded'})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e:
        try:
            body = json.loads(e.read())
        except Exception:
            body = {}
        raise GscError('Google refused the request (%s).' % (body.get('error') or e.code))
    except Exception:
        raise GscError('Google could not be reached.')


def begin(c, aid):
    state = secrets.token_urlsafe(24)
    _put(c, 'gscstate:' + state, {'aid': aid, 'exp': time.time() + 600})
    c.commit()
    q = urllib.parse.urlencode({'client_id': os.environ['GOOGLE_CLIENT_ID'], 'redirect_uri': redirect_uri(), 'response_type': 'code', 'scope': SCOPE,
                                'access_type': 'offline', 'prompt': 'consent', 'include_granted_scopes': 'true', 'state': state})
    return AUTH_URL + '?' + q


def finish(c, code, state):
    """Exchange the code, store the sealed refresh token. Returns True on success."""
    rec = _get(c, 'gscstate:' + (state or '')) if state else None
    c.execute('DELETE FROM serp_cache WHERE key=?', ('gscstate:' + (state or ''),))
    if not rec or rec['exp'] < time.time() or not code:
        c.commit()
        return False
    try:
        tok = _post_form(TOKEN_URL, {'code': code, 'client_id': os.environ['GOOGLE_CLIENT_ID'], 'client_secret': os.environ['GOOGLE_CLIENT_SECRET'],
                                     'redirect_uri': redirect_uri(), 'grant_type': 'authorization_code'})
    except GscError:
        c.commit()
        return False
    if not tok.get('refresh_token') or SCOPE not in (tok.get('scope') or ''):
        c.commit()
        return False
    _put(c, 'gscconn:' + rec['aid'], {'token': seal(tok['refresh_token']), 'created': dt.datetime.now(dt.timezone.utc).isoformat()})
    c.commit()
    return True


def disconnect(c, aid):
    conn = _get(c, 'gscconn:' + aid)
    if conn:
        try:
            _post_form(REVOKE_URL, {'token': unseal(conn['token'])})
        except GscError:
            pass
    c.execute('DELETE FROM serp_cache WHERE key=? OR key LIKE ?', ('gscconn:' + aid, f'gsc:{aid}:%'))
    c.commit()


def _access_token(c, aid):
    conn = _get(c, 'gscconn:' + aid)
    if not conn:
        raise GscError('Search Console is not connected.')
    tok = _post_form(TOKEN_URL, {'client_id': os.environ['GOOGLE_CLIENT_ID'], 'client_secret': os.environ['GOOGLE_CLIENT_SECRET'], 'refresh_token': unseal(conn['token']), 'grant_type': 'refresh_token'})
    if not tok.get('access_token'):
        raise GscError('Google did not accept the saved connection. Reconnect Search Console.')
    return tok['access_token']


def _call(c, aid, method, path, body=None):
    req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body is not None else None, method=method,
                                 headers={'Authorization': 'Bearer ' + _access_token(c, aid), 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            return json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e:
        raise GscError('Google Search Console refused the request (%s).' % e.code if e.code != 403 else 'Your Google account does not have access to that site in Search Console.')
    except Exception:
        raise GscError('Google Search Console could not be reached.')


def sites(c, aid):
    return [{'site': s['siteUrl'], 'level': s.get('permissionLevel')} for s in (_call(c, aid, 'GET', '/sites').get('siteEntry') or []) if s.get('permissionLevel') != 'siteUnverifiedUser']


def _range():
    end = dt.date.today() - dt.timedelta(days=3)
    return (end - dt.timedelta(days=27)).isoformat(), end.isoformat()


def query_rows(c, aid, site, dimensions, limit=250):
    start, end = _range()
    data = _call(c, aid, 'POST', '/sites/%s/searchAnalytics/query' % urllib.parse.quote(site, safe=''),
                 {'startDate': start, 'endDate': end, 'dimensions': dimensions, 'rowLimit': limit})
    return data.get('rows') or []


def keyword_ideas(c, aid, site, existing):
    """Real queries people used to find the site, as scan ideas. Skips keywords already being scanned."""
    have = {e.lower().strip() for e in existing}
    out = []
    for r in query_rows(c, aid, site, ['query'], 250):
        q = r['keys'][0]
        if q.lower() in have or len(q) < 3 or len(q) > 120 or r.get('impressions', 0) < 10:
            continue
        pos = round(r.get('position', 0), 1)
        out.append({'keyword': q, 'impressions': int(r.get('impressions', 0)), 'clicks': int(r.get('clicks', 0)), 'position': pos,
                    'why': ('Page 1 already (position %s): scan it to see where you rank on the map.' % pos) if pos <= 10 else ('Shown %d times but ranks around position %s on the website: a good one to track.' % (r.get('impressions', 0), pos))})
    out.sort(key=lambda x: -x['impressions'])
    return out[:25]


def pages_for_area(c, aid, site, area_words):
    """Pages whose address or search queries mention the area, with what Google says about them."""
    words = [w.lower() for w in area_words if w and len(w) >= 3]
    pages = {}
    for r in query_rows(c, aid, site, ['page', 'query'], 1000):
        page, q = r['keys']
        hay = (urllib.parse.unquote(page) + ' ' + q).lower()
        if not any(w in hay for w in words):
            continue
        p = pages.setdefault(page, {'page': page, 'impressions': 0, 'clicks': 0, 'pos_sum': 0.0, 'n': 0, 'top_query': None, 'top_imp': -1})
        p['impressions'] += int(r.get('impressions', 0)); p['clicks'] += int(r.get('clicks', 0))
        p['pos_sum'] += r.get('position', 0) * r.get('impressions', 0); p['n'] += r.get('impressions', 0)
        if r.get('impressions', 0) > p['top_imp']:
            p['top_query'], p['top_imp'] = q, r.get('impressions', 0)
    out = [{'page': p['page'], 'impressions': p['impressions'], 'clicks': p['clicks'], 'position': round(p['pos_sum'] / p['n'], 1) if p['n'] else None, 'top_query': p['top_query']} for p in pages.values()]
    out.sort(key=lambda x: -x['impressions'])
    return out[:5]

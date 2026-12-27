"""NAP consistency check: compare a business's Google profile (name, address, phone, hours) with what its own website shows.

Fetches at most three public pages of the website (home page, a contact page if linked) from our server. Free: no credits and
no paid provider. Every request is checked so it can never reach private or internal addresses.
"""
import html as htmllib
import ipaddress
import json
import re
import socket
import urllib.error
import urllib.parse
import urllib.request

MAX_BYTES = 400_000
TIMEOUT = 6
UA = 'Mozilla/5.0 (compatible; GridlocalNapCheck/1.0)'
PHONE_RE = re.compile(r'(?<!\d)(?:\+?1[\s.\-]?)?\(?(\d{3})\)?[\s.\-]?(\d{3})[\s.\-]?(\d{4})(?!\d)')


class FetchError(ValueError):
    pass


def _check_host(url):
    p = urllib.parse.urlparse(url)
    if p.scheme not in ('http', 'https') or not p.hostname:
        raise FetchError('Enter a website address starting with http:// or https://')
    if p.port not in (None, 80, 443):
        raise FetchError('That web address uses an unusual port.')
    try:
        infos = socket.getaddrinfo(p.hostname, p.port or (443 if p.scheme == 'https' else 80), type=socket.SOCK_STREAM)
    except OSError:
        raise FetchError('That website could not be found.')
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            raise FetchError('That address is not a public website.')


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


def fetch(url):
    """Return (final_url, html). Follows up to 3 redirects, re-checking every hop."""
    opener = urllib.request.build_opener(_NoRedirect)
    for _ in range(4):
        _check_host(url)
        req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml'})
        try:
            with opener.open(req, timeout=TIMEOUT) as r:
                if 'html' not in (r.headers.get('Content-Type') or 'html').lower():
                    raise FetchError('That page is not a web page.')
                return url, r.read(MAX_BYTES).decode(r.headers.get_content_charset() or 'utf-8', 'replace')
        except urllib.error.HTTPError as e:
            if e.code in (301, 302, 303, 307, 308) and e.headers.get('Location'):
                url = urllib.parse.urljoin(url, e.headers['Location'])
                continue
            raise FetchError(f'The website answered with an error ({e.code}).')
        except (urllib.error.URLError, OSError):
            raise FetchError('The website did not respond.')
    raise FetchError('The website redirected too many times.')


def _digits(s):
    d = re.sub(r'\D', '', s or '')
    return d[-10:] if len(d) >= 10 else d


def _section(h, tag):
    return ' '.join(re.findall(r'<%s\b[^>]*>(.*?)</%s>' % (tag, tag), h, re.S | re.I))


def _text(h):
    h = re.sub(r'<(script|style|noscript)\b.*?</\1>', ' ', h, flags=re.S | re.I)
    return re.sub(r'\s+', ' ', htmllib.unescape(re.sub(r'<[^>]+>', ' ', h))).strip()


def _phones(h, text):
    found = {_digits(m.group(0)) for m in PHONE_RE.finditer(text)}
    found |= {_digits(urllib.parse.unquote(x)) for x in re.findall(r'href=["\']tel:([^"\']+)', h, re.I)}
    return {x for x in found if len(x) == 10}


def _ld(h):
    out = []
    for blob in re.findall(r'<script[^>]+application/ld\+json[^>]*>(.*?)</script>', h, re.S | re.I):
        try:
            data = json.loads(blob.strip())
        except ValueError:
            continue
        stack = [data]
        while stack:
            n = stack.pop()
            if isinstance(n, list):
                stack.extend(n)
            elif isinstance(n, dict):
                stack.extend(v for v in n.values() if isinstance(v, (dict, list)))
                t = n.get('@type')
                t = ' '.join(t) if isinstance(t, list) else str(t or '')
                if n.get('telephone') or n.get('address') or n.get('openingHoursSpecification') or n.get('openingHours'):
                    if 'Business' in t or 'Store' in t or 'Service' in t or 'Organization' in t or 'Contractor' in t or 'Plumber' in t or 'Electrician' in t:
                        out.append(n)
    return out


DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']


def _schema_hours(node):
    hours = {}
    spec = node.get('openingHoursSpecification')
    specs = spec if isinstance(spec, list) else [spec] if isinstance(spec, dict) else []
    for s in specs:
        days = s.get('dayOfWeek') or []
        days = days if isinstance(days, list) else [days]
        for d in days:
            k = str(d).split('/')[-1][:3].title()
            if k in DAYS and s.get('opens') and s.get('closes'):
                hours[k] = f"{str(s['opens'])[:5]}-{str(s['closes'])[:5]}"
    oh = node.get('openingHours')
    for line in (oh if isinstance(oh, list) else [oh] if oh else []):
        m = re.match(r'\s*([A-Za-z]{2})(?:\s*-\s*([A-Za-z]{2}))?\s+(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})', str(line))
        if m:
            short = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
            a = short.index(m.group(1).title()) if m.group(1).title() in short else None
            b = short.index(m.group(2).title()) if m.group(2) and m.group(2).title() in short else a
            if a is not None and b is not None:
                for i in range(a, b + 1):
                    hours[DAYS[i]] = '%02d:%s-%02d:%s' % (int(m.group(3).split(':')[0]), m.group(3).split(':')[1], int(m.group(4).split(':')[0]), m.group(4).split(':')[1])
    return hours


def _addr_tokens(address):
    a = (address or '').lower()
    number = re.match(r'\s*(\d+)', a)
    postal = re.search(r'\b([a-z]\d[a-z])\s?\d[a-z]\d\b|\b(\d{5})\b', a)
    street = re.sub(r'^\s*\d+\s*', '', a.split(',')[0])
    street_word = next((w for w in re.findall(r'[a-z]+', street) if len(w) >= 4), None)
    return (number.group(1) if number else None), (postal.group(1) or postal.group(2)) if postal else None, street_word


def check(website, gbp):
    """gbp: {'name','address','phone','hours'}. Returns {'pages': [...], 'checks': [...]}"""
    pages = []
    home_url, home = fetch(website)
    pages.append({'url': home_url, 'kind': 'Home page', 'html': home})
    m = re.search(r'<a\b[^>]*href=["\']([^"\']*contact[^"\']*)["\']', home, re.I)
    if m:
        target = urllib.parse.urljoin(home_url, htmllib.unescape(m.group(1)))
        if urllib.parse.urlparse(target).hostname == urllib.parse.urlparse(home_url).hostname and target.split('#')[0] != home_url:
            try:
                u, h = fetch(target.split('#')[0])
                pages.append({'url': u, 'kind': 'Contact page', 'html': h})
            except FetchError:
                pass
    where_phone, site_phones, schema_nodes, texts = {}, set(), [], []
    for pg in pages:
        h = pg['html']
        t = _text(h)
        texts.append(t.lower())
        pg['text'] = t
        for label, part in (('header', _section(h, 'header')), ('footer', _section(h, 'footer')), ('page body', h)):
            ph = _phones(part, _text(part))
            for x in ph:
                where_phone.setdefault(x, set()).add(f"{pg['kind'].lower()} {label}")
            site_phones |= ph
        schema_nodes += _ld(h)
    checks = []
    # Phone
    want = _digits(gbp.get('phone'))
    schema_phones = {_digits(n.get('telephone')) for n in schema_nodes if n.get('telephone')}
    if not want:
        checks.append({'item': 'Phone number', 'status': 'cannot_compare', 'message': 'No phone number is saved from the Google profile yet. Enter it below, or run a new Google Maps scan.', 'site': sorted(site_phones)})
    elif want in site_phones:
        locs = sorted(where_phone.get(want, []))
        checks.append({'item': 'Phone number', 'status': 'match', 'message': f"The Google number appears on the website ({', '.join(locs[:3])}).", 'site': sorted(site_phones)})
    elif site_phones:
        checks.append({'item': 'Phone number', 'status': 'mismatch', 'message': 'The website shows different numbers from the Google profile. Customers and Google see conflicting contact details.', 'site': sorted(site_phones)})
    else:
        checks.append({'item': 'Phone number', 'status': 'not_found', 'message': 'No phone number was found in the readable text of the pages checked. It may be in an image or loaded by script.', 'site': []})
    # Schema phone
    if schema_nodes:
        if want and schema_phones and want not in schema_phones:
            checks.append({'item': 'Schema markup phone', 'status': 'mismatch', 'message': 'The hidden business markup (schema) lists a different phone number from the Google profile.', 'site': sorted(schema_phones)})
        elif want and want in schema_phones:
            checks.append({'item': 'Schema markup phone', 'status': 'match', 'message': 'The business schema markup has the same phone number.', 'site': sorted(schema_phones)})
        else:
            checks.append({'item': 'Schema markup', 'status': 'cannot_compare', 'message': 'Business schema markup was found but it has no phone number.', 'site': []})
    else:
        checks.append({'item': 'Schema markup', 'status': 'not_found', 'message': 'No LocalBusiness schema markup was found. Adding it with the same name, address and phone helps Google trust the site.', 'site': []})
    # Address
    num, postal, street = _addr_tokens(gbp.get('address'))
    blob = ' '.join(texts)
    schema_addr = ' '.join(json.dumps(n.get('address')) for n in schema_nodes if n.get('address')).lower()
    haystack = blob + ' ' + schema_addr
    if not (num or postal or street):
        checks.append({'item': 'Address', 'status': 'cannot_compare', 'message': 'No address is saved from the Google profile. Enter it below.', 'site': []})
    else:
        hits = [bool(num and re.search(r'\b%s\b' % re.escape(num), haystack)), bool(street and street in haystack), bool(postal and postal in haystack.replace(' ', ''))]
        need = [x is not None for x in (num, street, postal)]
        got = sum(1 for h, n in zip(hits, need) if h and n)
        total = sum(need)
        if got == total:
            checks.append({'item': 'Address', 'status': 'match', 'message': 'The street number, street name and postal code from the Google profile all appear on the website.', 'site': []})
        elif got == 0:
            checks.append({'item': 'Address', 'status': 'mismatch' if (postal or num) else 'not_found', 'message': 'The Google address was not found on the pages checked. If the website shows another address, the two should be made identical.', 'site': []})
        else:
            checks.append({'item': 'Address', 'status': 'mismatch', 'message': 'Only part of the Google address appears on the website. Check the street, suite number and postal code match exactly.', 'site': []})
    # Hours
    site_hours = {}
    for n in schema_nodes:
        site_hours.update(_schema_hours(n))
    gh = gbp.get('hours') or {}
    if gh and site_hours:
        diffs = [f"{d}: Google {gh[d]}, website {site_hours[d]}" for d in DAYS if d in gh and d in site_hours and gh[d].replace(' ', '') != site_hours[d].replace(' ', '')]
        checks.append({'item': 'Opening hours', 'status': 'mismatch' if diffs else 'match', 'message': ('Hours differ: ' + '; '.join(diffs[:4])) if diffs else 'The hours in the website schema match the Google profile.', 'site': []})
    else:
        checks.append({'item': 'Opening hours', 'status': 'cannot_compare', 'message': 'Hours can only be compared when both the Google profile hours and website schema hours are available.' + ('' if gh else ' (No Google hours saved yet.)') + ('' if site_hours else ' (None found in the website schema.)'), 'site': []})
    # Name
    nm = re.sub(r'[^a-z0-9 ]', '', (gbp.get('name') or '').lower()).strip()
    if nm:
        checks.append({'item': 'Business name', 'status': 'match' if nm in re.sub(r'[^a-z0-9 ]', '', blob) else 'not_found',
                       'message': 'The business name appears on the website.' if nm in re.sub(r'[^a-z0-9 ]', '', blob) else 'The exact business name was not found on the pages checked. Use the same name everywhere.', 'site': []})
    return {'pages': [{'url': p['url'], 'kind': p['kind']} for p in pages], 'checks': checks}

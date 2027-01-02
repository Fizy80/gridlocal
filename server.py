"""Gridlocal local MVP. Run: python server.py. No third-party Python packages."""
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from http.cookies import SimpleCookie
from pathlib import Path
from contextlib import contextmanager
import datetime as dt
import hashlib
import hmac
import json
import math
import mimetypes
import os
import re
import secrets
import sqlite3
import time
import threading
from concurrent.futures import ThreadPoolExecutor
import provider
import searchapi
import extras
import stripe_billing
import emailer
import verification


class _ModuleProxy:
    """Lets extras.py reach this module's names (PLANS, is_admin, ...) whatever name the host runtime loaded it under."""
    def __getattr__(self, name):
        try:
            return globals()[name]
        except KeyError:
            raise AttributeError(name)


extras.SERVER = _ModuleProxy()
from urllib.parse import urlparse, quote, parse_qs
import urllib.request

ROOT = Path(__file__).resolve().parent
# DATABASE_URL (a Neon/Postgres connection string) makes data permanent. Without it the app uses SQLite:
# a local file, or an ephemeral /tmp file on Vercel that is wiped on every restart.
DATABASE_URL = os.environ.get('DATABASE_URL', '').strip()
if DATABASE_URL:
    import pgdb
INTEGRITY_ERRORS = (sqlite3.IntegrityError,) + ((pgdb.IntegrityError,) if DATABASE_URL else ())
DB = Path(os.environ.get('GRIDLOCAL_DB') or ('/tmp/gridlocal.sqlite3' if os.environ.get('VERCEL') else str(ROOT / 'data' / 'gridlocal.sqlite3')))
JOBS = ThreadPoolExecutor(max_workers=2)
CACHE_LOCK = threading.Lock()
CACHE_KEY_LOCKS = {}
CACHE_SECONDS = 86400
# Credit scale (12/20): credits are 2x smaller than before so Gridlocal shows more credits than Local Falcon at every tier.
# Plan credits, packs and per-point rates all scale together, so dollars per scan, margins and spend caps are unchanged.
CREDIT_SCALE = 2
PLANS = {'starter': {'name': 'Starter', 'credits': 6000 * CREDIT_SCALE, 'locations': 3, 'price': 19.99},
         'growth': {'name': 'Growth', 'credits': 12000 * CREDIT_SCALE, 'locations': 15, 'price': 39.99},
         'agency': {'name': 'Agency', 'credits': 25000 * CREDIT_SCALE, 'locations': 100, 'price': 79.99}}
# There is no free plan. A new account has plan 'none' (no credits, no locations) until it pays for a plan; only the
# "Explore with sample data" accounts use 'demo'. Both are kept out of PLANS so they never appear as plan cards.
_ZERO = {'price': 0.0, 'annual_price': 0.0, 'annual_monthly': 0.0, 'annual_saving': 0.0}
NO_PLAN = {'name': 'No plan', 'credits': 0, 'locations': 0, **_ZERO}
SAMPLE_PLAN = {'name': 'Sample explorer', 'credits': 150 * CREDIT_SCALE, 'locations': 1, **_ZERO}
def plan_def(plan_id):
    return PLANS.get(plan_id) or (SAMPLE_PLAN if plan_id == 'demo' else NO_PLAN)
ANNUAL_DISCOUNT_PCT = 20   # annual billing: 12 months for 80% of the monthly price. Credits are still granted monthly, never as a lump sum.
for _p in PLANS.values():
    _p['annual_price'] = round(_p['price'] * 12 * (1 - ANNUAL_DISCOUNT_PCT / 100), 2)
    _p['annual_monthly'] = round(_p['annual_price'] / 12, 2)
    _p['annual_saving'] = round(_p['price'] * 12 - _p['annual_price'], 2)
# 'grid' platforms are scanned point by point on a map; 'city' platforms (chat assistants) are
# repeated runs for one city, because they cannot be located to a grid point.
PLATFORMS = {'google_maps': {'name': 'Google Maps', 'kind': 'grid', 'live': True},
             'apple_maps': {'name': 'Apple Maps', 'kind': 'grid', 'live': True},
             'ai_mode': {'name': 'AI Mode', 'kind': 'grid', 'live': True},
             'ai_overviews': {'name': 'AI Overviews', 'kind': 'grid', 'live': True},
             'chatgpt': {'name': 'ChatGPT', 'kind': 'city', 'live': False},
             'gemini': {'name': 'Gemini', 'kind': 'city', 'live': False}}
CITY_RUNS = 5
LLM_PLATFORMS = ('chatgpt', 'gemini')   # city-level, not a grid; stay 'coming soon' for customers until an admin turns them on after the test passes
_FLAGS = {'at': 0.0}

def sync_platform_flags(c, force=False):
    """Admin-controlled on/off for ChatGPT and Gemini, stored as serp_cache platformlive:<id>. Refreshed at most every 30 seconds."""
    if not force and time.time() - _FLAGS['at'] < 30:
        return
    _FLAGS['at'] = time.time()
    for p in LLM_PLATFORMS:
        row = c.execute('SELECT results FROM serp_cache WHERE key=?', ('platformlive:' + p,)).fetchone()
        PLATFORMS[p]['live'] = bool(row and row['results'] == '1')

AI_POINT_CREDITS = 2 * CREDIT_SCALE   # credits one AI Mode or AI Overviews point uses; a map point uses CREDIT_SCALE
CITY_RUN_CREDITS = 2 * CREDIT_SCALE   # ChatGPT and Gemini, per run (not live yet)
CREDITS_PER_POINT = {'google_maps': CREDIT_SCALE, 'apple_maps': CREDIT_SCALE, 'ai_mode': AI_POINT_CREDITS, 'ai_overviews': AI_POINT_CREDITS}
EST_COST_PER_POINT = {'google_maps': 0.002, 'ai_mode': 0.004, 'ai_overviews': 0.004}   # provider list prices, shown only until real billing exists

# Credit packs a customer can buy without changing plan. Bought credits roll over and are only used once the month's
# plan credits run out. Every pack costs more per credit than a plan, so upgrading stays the better deal for regular use,
# and bigger packs cost less per credit.
CREDIT_PACKS = [{'id': 'pack_4k', 'credits': 2000 * CREDIT_SCALE, 'price': 9.99},
                {'id': 'pack_10k', 'credits': 5000 * CREDIT_SCALE, 'price': 22.99},
                {'id': 'pack_20k', 'credits': 10000 * CREDIT_SCALE, 'price': 39.99},
                {'id': 'pack_50k', 'credits': 25000 * CREDIT_SCALE, 'price': 89.99}]
OLD_PACK_IDS = {'pack_2k': 'pack_4k', 'pack_5k': 'pack_10k', 'pack_10k': 'pack_20k', 'pack_25k': 'pack_50k'}
MAX_AUTO_REFILLS = 3   # automatic purchases per account per month, so a runaway scan loop cannot keep buying

def scan_units(platform, size):
    """Credits a scan uses. Chat assistants are charged per run; map and AI platforms per grid point."""
    if PLATFORMS[platform]['kind'] == 'city':
        return CITY_RUNS * CITY_RUN_CREDITS
    return size*size*CREDITS_PER_POINT.get(platform, 1)
MAX_CAMPAIGN_ITEMS = 25   # locations or keywords in one campaign
MAX_CAMPAIGN_COMBOS = 50  # location x keyword combinations in one campaign
MAX_CENTER_KM = 60  # a live scan centered farther than this from its business is almost certainly a mistake

def owner_emails():
    return {e.strip().lower() for e in os.environ.get('GRIDLOCAL_LIVE_EMAILS', '').split(',') if e.strip()}

def customer_live_open():
    """Real scans for paying customers open only when Stripe is on and in live mode (or GRIDLOCAL_TEST_LIVE=1 is set on purpose),
    so nobody can unlock paid lookups with a test card or a demo plan switch."""
    return stripe_billing.enabled() and (not stripe_billing.test_mode() or os.environ.get('GRIDLOCAL_TEST_LIVE') == '1')

def live_allowed(who):
    """Paid lookups: always for the owner accounts; for customers only on a paid plan once customer_live_open().
    Pass an account row for the customer rule, or an email string for the owner-only rule."""
    email = who if isinstance(who, str) else who['email']
    allowed = owner_emails()
    if email.lower() in allowed if allowed else not os.environ.get('VERCEL'):
        return True
    return not isinstance(who, str) and who['plan'] in PLANS and customer_live_open()

TRACK_EVENTS = ('view_landing', 'view_free_scan', 'view_review_tools', 'review_link_made', 'view_gta', 'click_gta_spot', 'view_before_after', 'hero_try', 'pick_plan')


def is_admin(email):
    """Listed owner accounts have no monthly credit or location limit. Provider-side limits still apply."""
    return email.lower() in owner_emails()

def platform_ready(platform, who):
    owner = platform in LLM_PLATFORMS and is_admin(who if isinstance(who, str) else who['email'])   # the owner can run these before they are switched on for customers
    if not (PLATFORMS[platform]['live'] or owner) or not live_allowed(who):
        return False
    if platform in ('google_maps', 'ai_mode'):
        return provider.configured() or searchapi.configured()   # DataForSEO first; SearchApi only until its keys are added
    if platform in ('ai_overviews', 'chatgpt', 'gemini'):
        return provider.configured()
    return searchapi.configured()   # Apple Maps

_SCHEMA_READY = False
_SCHEMA_LOCK = threading.Lock()


MIGRATION_KEY = 'migration:credit-scale-2'

def migrate_free_plan(c):
    """The Free plan was removed: its sample-explorer accounts become 'demo', every other Free account becomes 'none' (must pick a plan). Idempotent."""
    c.execute("UPDATE accounts SET plan='demo' WHERE plan='free' AND email LIKE ?", ('demo-%@example.test',))
    c.execute("UPDATE accounts SET plan='none' WHERE plan='free'")
    c.commit()

def migrate_credit_scale(c):
    """One-time, idempotent: re-express every stored credit amount at CREDIT_SCALE x so nobody loses value.
    Dollars (spent, by_month, costs, caps) are untouched. Guarded by a marker row so it can never run twice."""
    c.execute('BEGIN IMMEDIATE')
    if c.execute('SELECT 1 FROM serp_cache WHERE key=?', (MIGRATION_KEY,)).fetchone():
        c.commit()
        return
    k = CREDIT_SCALE
    log = {'at': dt.datetime.now(dt.timezone.utc).isoformat(), 'factor': k, 'scans': 0, 'ledgers': 0, 'stats': 0}
    log['scans'] = c.execute('SELECT COUNT(*) AS n FROM scans').fetchone()['n']
    c.execute('UPDATE scans SET credits=credits*?', (k,))
    for row in c.execute("SELECT key, results FROM serp_cache WHERE key LIKE ?", ('credits:%',)).fetchall():
        try:
            led = json.loads(row['results'])
        except Exception:
            continue
        led['bought'] = int(led.get('bought', 0)) * k
        auto = led.get('auto') or {}
        if auto:
            if auto.get('below'):
                auto['below'] = int(auto['below']) * k
            auto['pack'] = OLD_PACK_IDS.get(auto.get('pack'), auto.get('pack'))
            led['auto'] = auto
        c.execute('UPDATE serp_cache SET results=? WHERE key=?', (json.dumps(led), row['key']))
        log['ledgers'] += 1
    for row in c.execute("SELECT key, results FROM serp_cache WHERE key LIKE ?", ('stats:cache:%',)).fetchall():
        try:
            st = json.loads(row['results'])
        except Exception:
            continue
        for rec in st.values():
            if isinstance(rec, dict) and 'credits' in rec:
                rec['credits'] = int(rec['credits']) * k
        c.execute('UPDATE serp_cache SET results=? WHERE key=?', (json.dumps(st), row['key']))
        log['stats'] += 1
    c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?)', (MIGRATION_KEY, time.time(), json.dumps(log)))
    c.commit()

def ensure_schema():
    """Create Postgres tables on first use, not at import, so an unreachable database cannot crash every request."""
    global _SCHEMA_READY
    if _SCHEMA_READY:
        return
    with _SCHEMA_LOCK:
        if _SCHEMA_READY:
            return
        c = pgdb.connect(DATABASE_URL)
        try:
            pgdb.create_schema(c)
            # Instances share one database, so only scans stuck for 30+ minutes count as interrupted.
            cutoff = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(minutes=30)).isoformat()
            c.execute("UPDATE scans SET status='interrupted' WHERE status='running' AND created<?", (cutoff,))
            c.commit()
            migrate_credit_scale(c)
            migrate_free_plan(c)
        except BaseException:
            c.rollback()
            raise
        finally:
            c.close()
        _SCHEMA_READY = True

@contextmanager
def connect():
    if DATABASE_URL:
        ensure_schema()
        pg = pgdb.connect(DATABASE_URL)
        try:
            yield pg
            pg.commit()
        except BaseException:
            pg.rollback()
            raise
        finally:
            pg.close()
        return
    c = sqlite3.connect(DB, timeout=15)
    c.row_factory = sqlite3.Row
    c.execute('PRAGMA foreign_keys=ON')
    try:
        with c:
            yield c
    finally:
        c.close()

def initialize():
    if DATABASE_URL:
        return  # schema is created lazily by ensure_schema()
    DB.parent.mkdir(parents=True, exist_ok=True)
    with connect() as c:
        c.executescript('''
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS accounts (
          id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
          name TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'starter');
        CREATE TABLE IF NOT EXISTS sessions (
          token TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), expires REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS businesses (
          id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
          name TEXT NOT NULL, address TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, place_id TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS scans (
          id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
          business_id TEXT NOT NULL REFERENCES businesses(id), created TEXT NOT NULL,
          keyword TEXT NOT NULL, size INTEGER NOT NULL, spacing REAL NOT NULL,
          credits INTEGER NOT NULL, mode TEXT NOT NULL, results TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS account_scans ON scans(account_id, created);
        CREATE TABLE IF NOT EXISTS campaigns (id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), name TEXT NOT NULL, created TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS serp_cache (key TEXT PRIMARY KEY, created REAL NOT NULL, results TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS location_groups (id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), name TEXT NOT NULL, created TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS location_group_members (group_id TEXT NOT NULL REFERENCES location_groups(id), business_id TEXT NOT NULL REFERENCES businesses(id), PRIMARY KEY(group_id,business_id));
        ''')
        columns = {r[1] for r in c.execute('PRAGMA table_info(scans)')}
        for column, declaration in [('status', "TEXT NOT NULL DEFAULT 'complete'"), ('cost', 'REAL NOT NULL DEFAULT 0'), ('center_lat', 'REAL'), ('center_lng', 'REAL'), ('campaign_id', 'TEXT'), ('platform', "TEXT NOT NULL DEFAULT 'google_maps'"), ('lease_token', 'TEXT'), ('lease_until', 'REAL')]:
            if column not in columns:
                c.execute(f'ALTER TABLE scans ADD COLUMN {column} {declaration}')
        c.execute("UPDATE scans SET status='interrupted' WHERE status='running'")
        c.commit()
        migrate_credit_scale(c)
        migrate_free_plan(c)

GOOGLE_ISSUERS = ('accounts.google.com', 'https://accounts.google.com')

def verify_google(credential):
    """Validate a Google Identity Services ID token with Google. Needs only the public client ID."""
    client_id = os.environ.get('GOOGLE_CLIENT_ID', '')
    if not client_id:
        raise ValueError('Google sign-in is not configured.')
    if not isinstance(credential, str) or not 20 <= len(credential) <= 8192:
        raise ValueError('Invalid Google credential.')
    try:
        with urllib.request.urlopen('https://oauth2.googleapis.com/tokeninfo?id_token=' + quote(credential, safe=''), timeout=10) as response:
            claims = json.load(response)
        valid = (claims.get('aud') == client_id and claims.get('iss') in GOOGLE_ISSUERS
                 and str(claims.get('email_verified')).lower() == 'true'
                 and isinstance(claims.get('email'), str) and claims['email']
                 and float(claims.get('exp', 0)) > time.time())
    except Exception:
        valid = False
    if not valid:
        raise ValueError('Google sign-in could not be verified.')
    return claims

def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    return salt + ':' + hashlib.scrypt(password.encode(), salt=salt.encode(), n=16384, r=8, p=1).hex()

def text_field(data, field, minimum=1, maximum=200):
    value = data.get(field)
    if not isinstance(value, str) or not minimum <= len(value.strip()) <= maximum:
        raise ValueError(f'{field.replace("_", " ").capitalize()} must be {minimum}–{maximum} characters.')
    return value.strip()

def scan_config(data, business):
    size = data.get('size')
    radius = float(data.get('radius', (size-1)*float(data.get('spacing', 0))/2 if type(size) is int else 0))
    lat = float(data.get('center_lat', business['lat']))
    lng = float(data.get('center_lng', business['lng']))
    if type(size) is not int or size not in (3,5,7,9,11) or not all(map(math.isfinite,(radius,lat,lng))) or not .1 <= radius <= 100 or not -85 <= lat <= 85 or not -180 <= lng <= 180:
        raise ValueError('Choose a 3×3–11×11 grid, a 0.1–100 km radius, and valid center coordinates.')
    return size, 2*radius/(size-1), lat, lng

def grid(lat, lng, size, spacing):
    points = []
    for row in range(size):
        for col in range(size):
            north = ((size - 1) / 2 - row) * spacing
            east = (col - (size - 1) / 2) * spacing
            distance = math.hypot(north, east) / 6371.0088
            bearing = math.atan2(east, north)
            phi, lam = math.radians(lat), math.radians(lng)
            dest_phi = math.asin(math.sin(phi)*math.cos(distance) + math.cos(phi)*math.sin(distance)*math.cos(bearing))
            dest_lam = lam + math.atan2(math.sin(bearing)*math.sin(distance)*math.cos(phi), math.cos(distance)-math.sin(phi)*math.sin(dest_phi))
            points.append({'row': row, 'col': col, 'lat': round(math.degrees(dest_phi), 7), 'lng': round((math.degrees(dest_lam)+180)%360-180, 7)})
    return points

SAMPLE_NAMES = ['Sample competitor A', 'Sample competitor B', 'Sample competitor C', 'Sample competitor D', 'Sample competitor E']
SAMPLE_SOURCES = ['sample-reviews.example', 'sample-directory.example', 'sample-news.example', 'sample-forum.example']

def demo_results(business, keyword, size, spacing, center=None, platform='google_maps'):
    """Synthetic, repeatable ranks. Never presented as observations of any real platform."""
    kind = PLATFORMS[platform]['kind']
    lat, lng = center or (business['lat'], business['lng'])
    tag = '' if platform == 'google_maps' else platform + ':'
    if kind == 'city':
        points = [{'row': 0, 'col': i, 'lat': lat, 'lng': lng, 'run': i+1} for i in range(CITY_RUNS)]
        for p in points:
            seed = hashlib.sha256(f'{tag}{keyword.lower()}:run{p["run"]}'.encode()).digest()
            p['rank'] = 1 + seed[1] % 4 if seed[0] % 10 < 6 else None
            p['competitors'] = ranked_names(business, p['rank'], 4)
            p['answer'] = ('Sample answer (illustrative text, not a real %s response): for "%s", this assistant '
                           'lists a few local options%s.' % (PLATFORMS[platform]['name'], keyword,
                           ' and includes the business' if p['rank'] else ' but does not mention the business'))
            p['sources'] = SAMPLE_SOURCES[:1 + seed[2] % 3]
        return points
    points = grid(lat, lng, size, spacing)
    for p in points:
        seed = hashlib.sha256(f'{tag}{keyword.lower()}:{p["lat"]}:{p["lng"]}'.encode()).digest()
        d = math.hypot(p['row']-(size-1)/2, p['col']-(size-1)/2)
        if platform in ('ai_mode', 'ai_overviews'):
            # AI answers name only a handful of businesses, so most far-away points miss entirely.
            rank = max(1, round(d*spacing*1.5 + seed[0] % 4 + (0 if platform == 'ai_mode' else 1)))
            p['rank'] = rank if rank <= 5 else None
            p['sources'] = SAMPLE_SOURCES[:1 + seed[2] % 3]
            p['competitors'] = ranked_names(business, p['rank'], 4)
            continue
        rank = max(1, round(1 + d*spacing*2.7 + (p['col']-(size-1)/2)*1.1 + seed[0]%5-2 + (1 + seed[1] % 3 if platform == 'apple_maps' else 0)))
        p['rank'] = rank if rank <= 20 else None
        results = [{'name': name, 'rank': i+1} for i, name in enumerate(SAMPLE_NAMES)]
        if p['rank'] is not None:
            results = [r for r in results if r['rank'] != rank]
            results.append({'name': business['name'], 'rank': rank, 'target': True})
        p['competitors'] = sorted(results, key=lambda r: r['rank'])
    return points

def ranked_names(business, rank, slots):
    """A short recommended-businesses list with the target at `rank` (or absent)."""
    names = SAMPLE_NAMES[:slots]
    if rank is None:
        return [{'name': n, 'rank': i+1} for i, n in enumerate(names)]
    others = iter(names)
    return [{'name': business['name'], 'rank': i+1, 'target': True} if i+1 == rank else {'name': next(others), 'rank': i+1}
            for i in range(max(rank, slots))]

def metrics(points):
    completed = [p for p in points if p.get('status', 'complete') == 'complete']
    ranks = [p['rank'] for p in completed if p.get('rank') is not None]
    named = [p for p in completed if p.get('rank') is not None or p.get('mentioned')]
    if any(p.get('answer_only') for p in completed):
        # AI answers name businesses in text without a position, so there is no rank to average: only who is named.
        return {'average': None, 'atrp': None, 'solv': None, 'top3': None, 'found': len(named), 'total': len(points), 'completed': len(completed)}
    return {'average': round(sum(ranks)/len(ranks), 1) if ranks else None,
            'atrp': round(sum(p['rank'] if p.get('rank') is not None else 101 for p in completed)/len(completed), 1) if completed else None,
            'solv': round(100*sum(r <= 3 for r in ranks)/len(completed)) if completed else None,
            'top3': round(100*sum(r <= 3 for r in ranks)/len(completed)) if completed else None,
            'found': len(named), 'total': len(points), 'completed': len(completed)}

def engine_tag(platform):
    """Which provider answers a platform. Part of the cache key, so results from different providers never mix."""
    if platform == 'google_maps':
        return 'dataforseo-maps-live-v2' if provider.configured() else 'searchapi-gmaps-v1'
    if platform == 'ai_mode':
        return 'dataforseo-aimode-v1' if provider.configured() else 'searchapi-aimode-v1'
    return {'apple_maps': 'searchapi-apple-v1', 'ai_overviews': 'dataforseo-aio-v1'}[platform]

def cache_key(point, keyword, platform='google_maps'):
    settings = [engine_tag(platform), keyword.strip().casefold(), point['lat'], point['lng'],
                '15z', 'en', 'desktop', 100, False, False]
    return hashlib.sha256(json.dumps(settings, separators=(',', ':')).encode()).hexdigest()

def retarget(competitors, platform, place_id, business):
    if platform in ('apple_maps', 'ai_mode', 'ai_overviews'):
        return [{**item, 'target': searchapi.is_target(item, business)} for item in competitors]
    target_id = 'feature_id' if place_id.startswith('0x') else 'place_id'
    return [{**item, 'target': str(item.get(target_id) or '') == place_id} for item in competitors]

def live_lookup(point, keyword, place_id, platform, business):
    if platform == 'google_maps':
        return provider.lookup_google_maps(point, keyword, place_id) if provider.configured() else searchapi.lookup_google_maps(point, keyword, business)
    if platform == 'ai_mode':
        return provider.lookup_ai_mode(point, keyword, business) if provider.configured() else searchapi.lookup_ai_mode(point, keyword, business)
    if platform == 'ai_overviews':
        return provider.lookup_ai_overviews(point, keyword, business)
    return searchapi.lookup(point, keyword, business)   # Apple Maps

def cached_lookup(point, keyword, place_id, platform='google_maps', business=None):
    key = cache_key(point, keyword, platform)
    with CACHE_LOCK:
        key_lock = CACHE_KEY_LOCKS.setdefault(key, threading.Lock())
    with key_lock:
        with connect() as c:
            row = c.execute('SELECT created,results FROM serp_cache WHERE key=?', (key,)).fetchone()
        if row and time.time()-row['created'] < CACHE_SECONDS:
            stored = json.loads(row['results'])
            items, extra = (stored['items'], stored.get('extra') or {}) if isinstance(stored, dict) else (stored, {})
            competitors = retarget(items, platform, place_id, business)
            rank = next((item['rank'] for item in competitors if item['target']), None)
            hit = {'rank': rank, 'competitors': competitors, 'cost': 0.0,
                   'status': 'complete', 'depth': 100, 'cached': True,
                   'observed_at': dt.datetime.fromtimestamp(row['created'], dt.timezone.utc).isoformat()}
            if platform in ('ai_mode', 'ai_overviews'):
                hit.update(extra)
                hit['mentioned'] = rank is not None or bool(extra.get('mentioned'))
            return hit
        result = live_lookup(point, keyword, place_id, platform, business)
        if result.get('status') == 'complete':
            now = time.time()
            normalized = [{**item, 'target': False} for item in result['competitors']]
            stored = {'items': normalized, 'extra': {k: result[k] for k in ('mentioned', 'sources', 'answer', 'answer_only') if k in result}}
            with connect() as c:
                c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET created=excluded.created, results=excluded.results',
                          (key, now, json.dumps(stored)))
            result['cached'] = False
            result['observed_at'] = dt.datetime.fromtimestamp(now, dt.timezone.utc).isoformat()
        return result

VOLUME_SECONDS = 30*86400   # search volume is a monthly average, so a month-old answer is still good
VOLUME_LOCK = threading.Lock()
MAX_VOLUME_KEYWORDS = 30

def volume_key(location, keyword):
    return hashlib.sha256(json.dumps(['dataforseo-volume-v1', location, 'en', keyword], sort_keys=True, separators=(',', ':')).encode()).hexdigest()

def spend_key():
    return 'spend:volume:' + dt.datetime.now(dt.timezone.utc).strftime('%Y-%m')

def add_volume_spend(c, dollars):
    """Running total of what keyword lookups cost this month (kept beside the cache; call under VOLUME_LOCK)."""
    if not dollars:
        return
    row = c.execute('SELECT results FROM serp_cache WHERE key=?', (spend_key(),)).fetchone()
    total = (json.loads(row['results']).get('cost', 0) if row else 0) + dollars
    c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET created=excluded.created, results=excluded.results',
              (spend_key(), time.time(), json.dumps({'cost': round(total, 6)})))

def month_spend(c, aid):
    """Dollars billed by the data provider this month: this account's scans plus keyword lookups."""
    month = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m')
    scans = c.execute('SELECT COALESCE(SUM(cost),0) FROM scans WHERE account_id=? AND created LIKE ?', (aid, month+'%')).fetchone()[0]
    row = c.execute('SELECT results FROM serp_cache WHERE key=?', (spend_key(),)).fetchone()
    lookups = json.loads(row['results']).get('cost', 0) if row else 0
    return {'scans': round(float(scans), 4), 'keywords': round(float(lookups), 4), 'total': round(float(scans) + float(lookups), 4)}

def ledger_key(aid):
    return 'credits:' + aid

def credit_ledger(c, aid):
    """Credits an account bought (they roll over) and its auto-refill setting, kept beside the cache, one row per account."""
    row = c.execute('SELECT results FROM serp_cache WHERE key=?', (ledger_key(aid),)).fetchone()
    return json.loads(row['results']) if row else {}

def save_ledger(c, aid, ledger):
    c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET created=excluded.created, results=excluded.results',
              (ledger_key(aid), time.time(), json.dumps(ledger)))

def billing_of(c, aid):
    """How an account pays: monthly (default) or annual, and since when. Kept beside the credit ledger."""
    row = c.execute('SELECT results FROM serp_cache WHERE key=?', ('billing:' + aid,)).fetchone()
    try:
        b = json.loads(row['results']) if row else {}
    except Exception:
        b = {}
    return {'interval': 'annual' if b.get('interval') == 'annual' else 'monthly', 'since': b.get('since')}

def pending_plan(c, aid):
    """The plan a new customer chose on the homepage but has not paid for yet."""
    row = c.execute('SELECT results FROM serp_cache WHERE key=?', ('signupplan:' + aid,)).fetchone()
    try:
        p = json.loads(row['results']) if row else None
    except Exception:
        p = None
    return p if p and p.get('plan') in PLANS else None

def remember_chosen_plan(c, aid, data):
    """Store the plan picked before signing up. Nothing is assigned: the plan only changes after payment."""
    plan = data.get('plan')
    if plan not in PLANS:
        return None
    chosen = {'plan': plan, 'interval': 'annual' if data.get('interval') == 'annual' else 'monthly'}
    c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET created=excluded.created, results=excluded.results', ('signupplan:' + aid, time.time(), json.dumps(chosen)))
    return chosen

def credit_status(c, account, used):
    """Plan credits reset every month. Bought credits roll over and are only used once that month's plan credits run out,
    so what they have used is the overflow of each month since the first purchase."""
    aid, plan = account['id'], plan_def(account['plan'])['credits']
    ledger = credit_ledger(c, aid)
    bought, since = int(ledger.get('bought', 0)), ledger.get('since')
    consumed = 0
    if bought and since:
        rows = c.execute("SELECT substr(created,1,7) AS m, COALESCE(SUM(credits),0) AS n FROM scans WHERE account_id=? AND created>=? GROUP BY substr(created,1,7)", (aid, since)).fetchall()
        consumed = sum(max(0, int(r['n'])-plan) for r in rows)
    bonus = ledger.get('bonus') or {}
    bonus_now = int(bonus.get('credits', 0)) if bonus.get('expires', '') > dt.datetime.now(dt.timezone.utc).isoformat() else 0
    plan_left = max(0, plan+bonus_now-used)
    bought_left = max(0, bought-consumed)
    return {'plan_left': plan_left, 'bought_left': bought_left, 'left': plan_left+bought_left, 'limit': used+plan_left+bought_left,
            'auto': ledger.get('auto') or {'enabled': False}, 'bonus': {'credits': bonus_now, 'expires': bonus.get('expires')} if bonus_now else None}

def add_credits(c, aid, pack):
    ledger = credit_ledger(c, aid)
    ledger['bought'] = int(ledger.get('bought', 0)) + pack['credits']
    ledger['spent'] = round(float(ledger.get('spent', 0)) + pack['price'], 2)
    ledger['packs'] = int(ledger.get('packs', 0)) + 1
    ledger.setdefault('since', dt.datetime.now(dt.timezone.utc).strftime('%Y-%m'))
    month = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m')
    by_month = ledger.setdefault('by_month', {})
    by_month[month] = round(float(by_month.get(month, 0)) + pack['price'], 2)
    save_ledger(c, aid, ledger)
    extras.record_payment(c, aid, pack['price'], 'pack')
    return credit_ledger(c, aid)   # reload: the first payment of a referred customer may have added the signup bonus

def maybe_autorefill(c, account, used):
    """Buy the customer's chosen pack when their credits drop below the level they set (at most MAX_AUTO_REFILLS a month).
    Returns the credits added, or 0."""
    ledger = credit_ledger(c, account['id'])
    auto = ledger.get('auto') or {}
    if not auto.get('enabled') or live_allowed(account['email']):
        return 0
    month = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m')
    count = int(auto.get('count', 0)) if auto.get('month') == month else 0
    pack = next((k for k in CREDIT_PACKS if k['id'] == auto.get('pack')), None)
    if count >= MAX_AUTO_REFILLS or not pack or credit_status(c, account, used)['left'] >= int(auto.get('below', 0)):
        return 0
    ledger = add_credits(c, account['id'], pack)
    ledger['auto'] = {**auto, 'month': month, 'count': count+1}
    save_ledger(c, account['id'], ledger)
    return pack['credits']

def admin_margin(c):
    """Provider cost against plan prices, from what the data provider billed this month (live scans only)."""
    month = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m')
    rows = c.execute("SELECT platform, COUNT(*) AS n_scans, COALESCE(SUM(size*size),0) AS points, COALESCE(SUM(credits),0) AS credits, COALESCE(SUM(cost),0) AS cost FROM scans WHERE mode='live' AND created LIKE ? AND status IN ('complete','partial') GROUP BY platform", (month+'%',)).fetchall()
    seen = {r['platform']: r for r in rows}
    platforms = []
    for pid in ('google_maps', 'ai_mode', 'ai_overviews', 'apple_maps'):
        r = seen.get(pid)
        points = int(r['points']) if r else 0
        cost = float(r['cost']) if r else 0.0
        if points and cost > 0:
            per_point, basis = cost/points, 'billed'
        elif pid == 'apple_maps':
            per_point, basis = 0.0, 'flat subscription'
        else:
            per_point, basis = EST_COST_PER_POINT[pid], 'estimate'
        platforms.append({'platform': pid, 'name': PLATFORMS[pid]['name'], 'scans': int(r['n_scans']) if r else 0, 'points': points,
                          'credits': int(r['credits']) if r else 0, 'cost': round(cost, 4), 'cost_per_point': round(per_point, 5),
                          'credits_per_point': CREDITS_PER_POINT[pid], 'basis': basis})
    plans = []
    for pid, p in PLANS.items():
        full = {}
        for item in platforms:
            cost = p['credits']/item['credits_per_point']*item['cost_per_point']
            full[item['platform']] = {'cost': round(cost, 2), 'margin': round(p['price']-cost, 2), 'margin_pct': round(100*(p['price']-cost)/p['price'])}
        plans.append({'id': pid, 'name': p['name'], 'price': p['price'], 'credits': p['credits'], 'full_use': full})
    row = c.execute('SELECT results FROM serp_cache WHERE key=?', (spend_key(),)).fetchone()
    keywords = float(json.loads(row['results']).get('cost', 0)) if row else 0.0
    scans_cost = sum(item['cost'] for item in platforms)
    worst = max(item['cost_per_point']/item['credits_per_point'] for item in platforms)   # provider cost of one credit on the dearest platform
    packs = [{'id': k['id'], 'credits': k['credits'], 'price': k['price'], 'cost': round(k['credits']*worst, 2), 'margin': round(k['price']-k['credits']*worst, 2),
              'margin_pct': round(100*(k['price']-k['credits']*worst)/k['price'])} for k in CREDIT_PACKS]
    return {'month': month, 'platforms': platforms, 'plans': plans, 'packs': packs, 'scan_spend': round(scans_cost, 4), 'keyword_spend': round(keywords, 4), 'total': round(scans_cost+keywords, 4)}

def safe_margin(c):
    """The admin margin table must never break the page it sits on."""
    try:
        return admin_margin(c)
    except Exception:
        return None

def keyword_volumes(business, raw):
    """Monthly searches for suggested keywords. Answers are cached for a month per keyword and country, and one provider
    call covers every keyword not already cached, so a list of ideas costs one flat lookup at most."""
    seen, clean = set(), []
    for word in raw:
        if not isinstance(word, str):
            continue
        word = ' '.join(word.lower().split())
        if 2 <= len(word) <= 80 and len(word.split()) <= 10 and word not in seen:
            seen.add(word)
            clean.append(word)
    location, country = provider.location_for(business['address'], business['lat'], business['lng'])
    if not clean:
        return {'available': True, 'volumes': {}, 'country': country, 'note': ''}
    out, missing, note = {}, [], ''
    with VOLUME_LOCK:
        now = time.time()
        with connect() as c:
            for word in clean:
                row = c.execute('SELECT created,results FROM serp_cache WHERE key=?', (volume_key(location, word),)).fetchone()
                if row and now-row['created'] < VOLUME_SECONDS:
                    out[word] = json.loads(row['results'])
                else:
                    missing.append(word)
        if missing:
            try:
                got, billed = provider.search_volumes(missing, location)
            except provider.ProviderError as e:
                got, billed, note = None, 0.0, e.message
            if got is not None:
                with connect() as c:
                    add_volume_spend(c, billed)
                    for word in missing:
                        out[word] = got[word]
                        c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET created=excluded.created, results=excluded.results',
                                  (volume_key(location, word), now, json.dumps(got[word])))
    return {'available': True, 'volumes': out, 'country': country, 'note': note}

ADVANCE_BUDGET = float(os.environ.get('GRIDLOCAL_ADVANCE_BUDGET', '35'))  # seconds of lookups per request; Vercel functions are given 60s in vercel.json
LEASE_SECONDS = 90
STALE_MINUTES = 30

def running_cutoff():
    return (dt.datetime.now(dt.timezone.utc) - dt.timedelta(minutes=STALE_MINUTES)).isoformat()

def claim_scan(sid):
    """One worker at a time per scan. A crashed or frozen worker's lease simply expires."""
    token, now = secrets.token_hex(8), time.time()
    with connect() as c:
        rows = c.execute("UPDATE scans SET lease_token=?,lease_until=? WHERE id=? AND status='running' AND (lease_until IS NULL OR lease_until<?) RETURNING id",
                         (token, now+LEASE_SECONDS, sid, now)).fetchall()
    return token if rows else None

def owns_scan(sid, token, extend=True):
    with connect() as c:
        if extend:
            rows = c.execute("UPDATE scans SET lease_until=? WHERE id=? AND lease_token=? AND status='running' RETURNING id",
                             (time.time()+LEASE_SECONDS, sid, token)).fetchall()
        else:
            rows = c.execute("SELECT id FROM scans WHERE id=? AND lease_token=? AND status='running'", (sid, token)).fetchall()
    return bool(rows)

def advance_scan(sid, budget=ADVANCE_BUDGET, workers=4):
    """Process pending points of a running live scan, then return. Safe to call repeatedly and from several places:
    serverless functions can be frozen after replying, so the browser's polling drives the scan to completion."""
    token = claim_scan(sid)
    if not token:
        return False
    try:
        with connect() as c:
            row = c.execute('SELECT * FROM scans WHERE id=?', (sid,)).fetchone()
            b = c.execute('SELECT * FROM businesses WHERE id=?', (row['business_id'],)).fetchone() if row else None
        if not row or not b:
            return False
        points, business = json.loads(row['results']), dict(b)
        keyword, platform, place_id = row['keyword'], row['platform'], b['place_id']
        if workers > 1 and provider.configured() and platform != 'apple_maps':
            workers = 8   # DataForSEO allows many simultaneous lookups; the AI platforms are slow, so run more at once
        halt = []
        streak = [None, 0]   # (kind, count) of consecutive refusals

        city_run = platform in LLM_PLATFORMS

        def lookup(p):
            if city_run:
                return llm_step(p)
            try:
                p.update(cached_lookup(p, keyword, place_id, platform, business))
            except provider.ProviderError as e:
                p.update({'status': 'error', 'rank': None, 'competitors': [], 'error': e.message, 'error_kind': e.kind, 'detail': e.detail})
                if e.fatal:
                    halt.append(e)
            except Exception:
                p.update({'status': 'error', 'rank': None, 'competitors': [], 'error': 'The lookup failed unexpectedly. No automatic retry was made.', 'error_kind': 'failed'})
            if p.get('status') == 'pending' and not p.get('task_id'):
                p.update({'status': 'error', 'rank': None, 'competitors': [], 'error': 'Lookup returned no result. No automatic retry was made.', 'error_kind': 'failed'})

        def llm_step(p):
            """Queue the run once, then check it on later passes. Still-queued runs stay pending; runs older than the limit fail and are refunded."""
            try:
                if not p.get('task_id'):
                    p['task_id'], p['posted_cost'] = provider.llm_post(platform, keyword, business)
                    p['posted'] = time.time()
                    p['wait_until'] = time.time() + 6
                    return
                got = provider.llm_get(platform, p['task_id'], business)
                if got is None:
                    if time.time() - p.get('posted', time.time()) > provider.LLM_TIMEOUT_SECONDS:
                        p.update({'status': 'error', 'rank': None, 'competitors': [], 'error': 'The assistant did not answer in time. This run was not charged.', 'error_kind': 'timeout'})
                    else:
                        p['wait_until'] = time.time() + 6
                    return
                p.update(got)
                p.pop('wait_until', None)
            except provider.ProviderError as e:
                p.update({'status': 'error', 'rank': None, 'competitors': [], 'error': e.message, 'error_kind': e.kind, 'detail': e.detail})
                if e.fatal:
                    halt.append(e)
            except Exception:
                p.update({'status': 'error', 'rank': None, 'competitors': [], 'error': 'The lookup failed unexpectedly. No automatic retry was made.', 'error_kind': 'failed'})

        deadline = time.time() + budget
        while time.time() < deadline:
            ready = [p for p in points if p.get('status') == 'pending' and p.get('wait_until', 0) <= time.time()]
            batch = ready[:workers]
            if not batch and city_run and any(p.get('status') == 'pending' for p in points) and owns_scan(sid, token):
                time.sleep(2)   # runs are queued at the provider; wait and check again until this request's time is used
                continue
            if not batch or not owns_scan(sid, token):
                break
            with ThreadPoolExecutor(max_workers=len(batch)) as pool:
                list(pool.map(lookup, batch))
            for p in batch:
                kind = p.get('error_kind')
                if kind in ('rate', 'unsupported', 'rejected', 'failed'):
                    streak[1] = streak[1] + 1 if streak[0] == kind else 1
                    streak[0] = kind
                else:
                    streak[:] = [None, 0]
            if not halt and streak[1] >= 3:
                halt.append(next(p for p in reversed(batch) if p.get('error_kind') == streak[0]))   # three refusals in a row for the same reason: stop before spending the rest
            if halt:
                reason = halt[0].message if isinstance(halt[0], provider.ProviderError) else halt[0].get('error')
                for p in points:
                    if p.get('status') == 'pending':
                        p.update({'status': 'error', 'rank': None, 'competitors': [], 'error': 'Not run: ' + reason, 'error_kind': 'skipped'})
            cost = sum(p.get('cost', 0) for p in points if p.get('status') == 'complete')
            with connect() as c:
                saved = c.execute('UPDATE scans SET results=?,cost=? WHERE id=? AND lease_token=? RETURNING id', (json.dumps(points), cost, sid, token)).fetchall()
            if not saved:
                return True  # another worker took over; stop without overwriting its results
        if not any(p.get('status') == 'pending' for p in points) and owns_scan(sid, token, extend=False):
            state = 'complete' if all(p['status'] == 'complete' for p in points) else 'partial' if any(p['status'] == 'complete' for p in points) else 'failed'
            # Only points that returned a result are charged: failed or skipped points are refunded.
            charged = round(scan_units(platform or 'google_maps', row['size']) * sum(1 for p in points if p['status'] == 'complete') / len(points)) if points else row['credits']
            with connect() as c:
                c.execute('UPDATE scans SET status=?, credits=? WHERE id=? AND lease_token=?', (state, charged, sid, token))
        return True
    finally:
        with connect() as c:
            c.execute('UPDATE scans SET lease_until=0 WHERE id=? AND lease_token=?', (sid, token))

def start_background(sid):
    """Local runs keep scanning in a thread. On Vercel the function may be frozen once it replies, so the
    browser's /advance polling does the work instead."""
    if not os.environ.get('VERCEL'):
        JOBS.submit(advance_scan, sid, 3600, 1)

def public_scan(row, details=False, admin=False):
    s = dict(row)
    if not admin:
        s.pop('cost', None)   # what lookups cost us is for the owner only
    s.pop('lease_token', None)
    s.pop('lease_until', None)
    points = json.loads(s.pop('results'))
    s['metrics'] = metrics(points)
    if not details:
        # One rank per grid point (0 = not found, -1 = no result) so the History list can draw thumbnails without loading every scan.
        n = int(s.get('size') or 0)
        if n and len(points) == n * n:
            def rk(p):
                if p.get('status') and p.get('status') != 'complete':
                    return -1
                r = p.get('rank')
                return 0 if r is None else int(r)
            s['ranks'] = [rk(p) for p in points]
    if details:
        s['points'] = points
        if s['mode'] == 'live':
            done = [p for p in points if p.get('status') == 'complete']
            # A business list is compared by name; an AI answer (which has no list) by its opening text.
            s['localization'] = {'points': len(done), 'distinct': len({tuple(c['name'] for c in p.get('competitors', [])[:5]) or (p.get('answer') or '')[:200] for p in done})}
    return s

def analytics(c, aid):
    rows = c.execute('''SELECT s.*,b.name AS business_name FROM scans s JOIN businesses b ON b.id=s.business_id
                        WHERE s.account_id=? ORDER BY s.created DESC LIMIT 500''', (aid,)).fetchall()
    series = {}
    competitors = {}
    for row in reversed(rows):
        points = json.loads(row['results'])
        m = metrics(points)
        if not m['completed']:
            continue
        label = (row['business_id'], row['keyword'].casefold(), row['mode'], row['platform'])
        series.setdefault(label, {'business_id': row['business_id'], 'business_name': row['business_name'],
                                  'keyword': row['keyword'], 'mode': row['mode'], 'platform': row['platform'], 'values': []})['values'].append(
                                      {'id': row['id'], 'created': row['created'], **m})
        for p in points:
            if p.get('status', 'complete') != 'complete':
                continue
            for item in p.get('competitors', []):
                if item.get('target') or not isinstance(item.get('rank'), int):
                    continue
                identity = item.get('place_id') or item.get('feature_id') or item.get('name')
                if not identity:
                    continue
                key = (row['mode'], str(identity))
                entry = competitors.setdefault(key, {'name': item.get('name') or 'Unnamed listing',
                                                      'place_id': item.get('place_id'), 'appearances': 0,
                                                      'top3': 0, 'wins': 0})
                entry['appearances'] += 1
                entry['top3'] += item['rank'] <= 3
                entry['wins'] += item['rank'] == 1
    return {'series': list(series.values()),
            'competitors': sorted(competitors.values(), key=lambda x: (x['top3'], x['appearances']), reverse=True)[:20]}

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def respond(self, data, status=200, cookie=None):
        content = json.dumps(data).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(content)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        if cookie:
            self.send_header('Set-Cookie', cookie)
        self.end_headers()
        self.wfile.write(content)

    def token(self):
        # Parse by hand: third-party scripts (Google sign-in's g_state) set cookies SimpleCookie rejects, which would drop ours.
        for part in self.headers.get('Cookie', '').split(';'):
            name, _, value = part.strip().partition('=')
            if name == 'session':
                return value
        return ''

    def account(self, c):
        token = hashlib.sha256(self.token().encode()).hexdigest()
        return c.execute('SELECT a.* FROM accounts a JOIN sessions s ON a.id=s.account_id WHERE s.token=? AND s.expires>?', (token, time.time())).fetchone()

    def session(self, c, account_id):
        token = secrets.token_urlsafe(32)
        c.execute('DELETE FROM sessions WHERE expires<?', (time.time(),))
        c.execute('INSERT INTO sessions VALUES (?,?,?)', (hashlib.sha256(token.encode()).hexdigest(), account_id, time.time()+86400*7))
        secure = '; Secure' if self.headers.get('X-Forwarded-Proto') == 'https' else ''
        return f'session={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800{secure}'

    def do_GET(self):
        path = urlparse(self.path).path
        if path == '/api/map-config':
            # Maps JavaScript browser keys are public; restrict them by HTTP referrer.
            return self.respond({'key': os.environ.get('GOOGLE_MAPS_API_KEY', ''), 'map_id': os.environ.get('GOOGLE_MAP_ID', 'DEMO_MAP_ID')})
        if path == '/api/auth-config':
            return self.respond({'support_email': os.environ.get('SUPPORT_EMAIL', ''), 'google_client_id': os.environ.get('GOOGLE_CLIENT_ID', ''),
                                 'plans': PLANS, 'credit_rates': CREDITS_PER_POINT, 'real_scans': customer_live_open(),
                                 'platforms': {k: {'name': v['name'], 'live': v['live']} for k, v in PLATFORMS.items()}})
        if path == '/verify':
            token = (parse_qs(urlparse(self.path).query).get('token') or [''])[0]
            with connect() as c:
                ok = verification.confirm(c, token)
                c.commit()
            self.send_response(302)
            self.send_header('Location', '/?verified=' + ('1' if ok else '0'))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            return
        if path == '/oauth/google/callback':
            import google_gsc
            q = parse_qs(urlparse(self.path).query)
            ok = False
            if google_gsc.configured() and not q.get('error'):
                with connect() as c:
                    ok = google_gsc.finish(c, (q.get('code') or [''])[0], (q.get('state') or [''])[0])
            self.send_response(302)
            self.send_header('Location', '/?gsc=' + ('1' if ok else '0'))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            return
        if path == '/api/cron/schedules':
            # Vercel Cron calls this daily. With CRON_SECRET set, Vercel sends it as a bearer token and anything else is refused.
            secret = os.environ.get('CRON_SECRET', '')
            if secret and not hmac.compare_digest(self.headers.get('Authorization', ''), 'Bearer ' + secret):
                return self.respond({'error': 'Not allowed.'}, 401)
            import agency, freescan, ranktrack
            with connect() as c:
                try:
                    freescan.followups(self, c)
                except Exception:
                    pass   # a mail problem must never stop the scheduled scans
                try:
                    ranktrack.cron(self, c, 15)
                except Exception:
                    pass
                return agency.cron(self, c)
        if path.startswith('/api/public-report/'):
            import agency
            with connect() as c:
                return agency.public_report(self, c, path.rsplit('/', 1)[-1])
        if path == '/api/review-check/config':
            import freereview
            with connect() as c:
                return freereview.public_config(self, c)
        if path == '/api/free-scan/config':
            import freescan
            with connect() as c:
                return freescan.public_config(self, c)
        m_free = re.fullmatch(r'/api/free-scan/([A-Za-z0-9_-]{10,40})', path)
        if m_free:
            import freescan
            with connect() as c:
                return freescan.view(self, c, m_free.group(1))
        if path.startswith('/report/'):
            path = '/report.html'
        if path == '/free-scan':
            path = '/free-scan.html'
        if path == '/review-tools':
            path = '/review-tools.html'
        if path in ('/privacy', '/terms'):
            path += '.html'
        if path.startswith('/r/'):
            with connect() as c:
                if extras.referral_redirect(self, c, path):
                    return
        if path.startswith('/api/'):
            with connect() as c:
                sync_platform_flags(c)
                account = self.account(c)
                if not account:
                    return self.respond({'error': 'Please sign in.'}, 401)
                if path == '/api/admin/track':
                    if not is_admin(account['email']):
                        return self.respond({'error': 'Not allowed.'}, 403)
                    rows = c.execute("SELECT key, results FROM serp_cache WHERE key LIKE 'track:%' ORDER BY key DESC LIMIT 400").fetchall()
                    out = {}
                    for r in rows:
                        _, day, ev = r['key'].split(':', 2)
                        out.setdefault(day, {})[ev] = int(r['results'])
                    return self.respond({'days': out})
                if self.headers.get('X-View-As') and is_admin(account['email']):
                    # Admin preview: every read below runs as the chosen sample plan or customer. Writes are refused in do_POST.
                    account, _ = extras.resolve_view_as(self, c, self.headers.get('X-View-As'))
                    if not account:
                        return self.respond({'error': 'That preview is not available.'}, 400)
                aid = account['id']
                if path == '/api/state':
                    month = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m')
                    used = c.execute('SELECT COALESCE(SUM(credits),0) FROM scans WHERE account_id=? AND created LIKE ?', (aid, month+'%')).fetchone()[0]
                    businesses = [dict(r) for r in c.execute('SELECT * FROM businesses WHERE account_id=? ORDER BY rowid', (aid,))]
                    admin = is_admin(account['email'])
                    scans = [public_scan(r, admin=admin) for r in c.execute('SELECT s.*, b.name AS business_name FROM scans s JOIN businesses b ON b.id=s.business_id WHERE s.account_id=? ORDER BY s.created DESC LIMIT 100', (aid,))]
                    campaigns = [dict(r) for r in c.execute('SELECT * FROM campaigns WHERE account_id=? ORDER BY created DESC LIMIT 50', (aid,))]
                    groups = []
                    for group in c.execute('SELECT * FROM location_groups WHERE account_id=? ORDER BY name', (aid,)):
                        item = dict(group)
                        item['business_ids'] = [r['business_id'] for r in c.execute('SELECT business_id FROM location_group_members WHERE group_id=?', (group['id'],))]
                        groups.append(item)
                    ready = {k: {**v, 'live': platform_ready(k, account), 'coming_soon': not v['live']} for k, v in PLATFORMS.items()}
                    return self.respond({'account': {'name': account['name'], 'email': account['email'], 'plan': account['plan'], 'admin': is_admin(account['email'])}, 'businesses': businesses, 'scans': scans, 'campaigns': campaigns, 'groups': groups, 'used': used, 'plans': PLANS, 'plan_info': plan_def(account['plan']), 'email': {'enabled': emailer.enabled(), 'verified': verification.is_verified(c, aid), 'address': account['email']}, 'pending_plan': pending_plan(c, aid) if account['plan'] not in PLANS else None, 'credit_rates': CREDITS_PER_POINT, 'credit_scale': CREDIT_SCALE, 'billing': billing_of(c, aid), 'stripe': {'enabled': stripe_billing.enabled(), 'test': stripe_billing.test_mode(), 'customer': bool(stripe_billing._customer_of(c, aid)) if stripe_billing.enabled() else False}, 'city_run_credits': CITY_RUN_CREDITS, 'credit': credit_status(c, account, used), 'credit_packs': CREDIT_PACKS, **({'spend': month_spend(c, aid), 'margin': safe_margin(c)} if admin else {}), 'platforms': ready, 'live_ready': any(v['live'] for v in ready.values()), 'mode': 'live' if any(v['live'] for v in ready.values()) else 'setup'})
                if path == '/api/analytics':
                    return self.respond(analytics(c, aid))
                if path.startswith('/api/scans/'):
                    row = c.execute('SELECT s.*, b.name AS business_name FROM scans s JOIN businesses b ON b.id=s.business_id WHERE s.id=? AND s.account_id=?', (path.split('/')[-1], aid)).fetchone()
                    return self.respond(public_scan(row, True, is_admin(account['email'])) if row else {'error': 'Scan not found.'}, 200 if row else 404)
                handled = extras.handle_get(self, c, account, path)
                if handled is not None:
                    return handled
            return self.respond({'error': 'Not found.'}, 404)
        target = (ROOT / 'static' / (path.lstrip('/') or 'index.html')).resolve()
        if not target.is_relative_to((ROOT/'static').resolve()) or not target.is_file():
            return self.respond({'error': 'Not found.'}, 404)
        body = target.read_bytes()
        nonce = secrets.token_urlsafe(24)
        if target.suffix == '.html':
            body = body.replace(b'__CSP_NONCE__', nonce.encode())
        self.send_response(200)
        self.send_header('Content-Type', mimetypes.guess_type(target)[0] or 'application/octet-stream')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', f"default-src 'self'; script-src 'nonce-{nonce}' 'strict-dynamic' https: 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/style; img-src 'self' data: https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.googleusercontent.com; connect-src 'self' https://*.googleapis.com https://*.google.com https://*.gstatic.com data: blob:; font-src https://fonts.gstatic.com; worker-src blob:; frame-src https://*.google.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if urlparse(self.path).path == '/api/stripe/webhook':
            return self.stripe_webhook()
        if self.headers.get('X-View-As'):
            return self.respond({'error': 'Read-only preview: nothing was changed. Exit the preview to make changes.'}, 403)
        # JSON-only writes and strict origin checking protect against cross-site requests.
        origin = self.headers.get('Origin')
        host = self.headers.get('Host', '')
        if origin and origin not in ('http://' + host, 'https://' + host):
            return self.respond({'error': 'Origin not allowed.'}, 403)
        if self.headers.get('Content-Type', '').split(';')[0] != 'application/json':
            return self.respond({'error': 'Use application/json.'}, 415)
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 16384:
                raise ValueError('Invalid request size.')
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError('Expected a JSON object.')
            path = urlparse(self.path).path
            advance = re.fullmatch(r'/api/scans/([0-9a-f]{32})/advance', path)
            if advance:
                return self.advance(advance.group(1))
            m_adv = re.fullmatch(r'/api/free-scan/([A-Za-z0-9_-]{10,40})/advance', path)
            if m_adv:
                import freescan
                return freescan.advance(self, m_adv.group(1))
            if path in ('/api/free-scan/confirm', '/api/free-scan/stop'):
                import freescan
                with connect() as c:
                    c.execute('BEGIN IMMEDIATE')
                    return (freescan.confirm_with if path.endswith('confirm') else freescan.stop)(self, c, data)
            if path == '/api/review-check':
                import freereview
                with connect() as c:
                    c.execute('BEGIN IMMEDIATE')
                    return freereview.check(self, c, data)
            if path == '/api/free-scan/start':
                import freescan
                with connect() as c:
                    c.execute('BEGIN IMMEDIATE')
                    return freescan.start_with(self, c, data)
            if path == '/api/track':
                # Privacy-friendly landing counts: only an allowlisted event name and today's date are stored. No IP, cookie or identity.
                ev = data.get('event')
                if ev not in TRACK_EVENTS:
                    return self.respond({'error': 'Unknown event.'}, 400)
                with connect() as c:
                    c.execute("INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET results=CAST(CAST(serp_cache.results AS INTEGER)+1 AS TEXT)",
                              (f"track:{time.strftime('%Y-%m-%d', time.gmtime())}:{ev}", time.time(), '1'))
                    c.commit()
                return self.respond({'ok': True})
            if path == '/api/keyword-volumes':
                return self.keyword_volumes_api(data)
            if path == '/api/google':
                data = {'claims': verify_google(data.get('credential'))}
            with connect() as c:
                c.execute('BEGIN IMMEDIATE')
                self.write_api(c, path, data)
        except (ValueError, TypeError, OverflowError) as e:
            self.respond({'error': str(e)}, 400)
        except INTEGRITY_ERRORS:
            self.respond({'error': 'That email is already registered.'}, 409)
        except Exception:
            self.respond({'error': 'The request could not be completed.'}, 500)

    def advance(self, sid):
        # Runs outside the write transaction: it can take ~40s and must not hold the writer lock.
        with connect() as c:
            a = self.account(c)
            owned = c.execute('SELECT id FROM scans WHERE id=? AND account_id=?', (sid, a['id'])).fetchone() if a else None
        if not a:
            return self.respond({'error': 'Please sign in.'}, 401)
        if not owned:
            return self.respond({'error': 'Scan not found.'}, 404)
        advance_scan(sid)
        with connect() as c:
            row = c.execute('SELECT s.*, b.name AS business_name FROM scans s JOIN businesses b ON b.id=s.business_id WHERE s.id=? AND s.account_id=?', (sid, a['id'])).fetchone()
        return self.respond(public_scan(row, True, is_admin(a['email'])))

    def keyword_volumes_api(self, data):
        # Runs outside the write transaction, like advance: the provider call must not hold the writer lock.
        with connect() as c:
            a = self.account(c)
            b = c.execute('SELECT * FROM businesses WHERE id=? AND account_id=?', (data.get('business_id'), a['id'])).fetchone() if a else None
        if not a:
            return self.respond({'error': 'Please sign in.'}, 401)
        if not live_allowed(a) or not provider.configured():
            return self.respond({'available': False, 'volumes': {}})
        if not b:
            return self.respond({'error': 'Business not found.'}, 404)
        words = data.get('keywords')
        if not isinstance(words, list) or not 1 <= len(words) <= MAX_VOLUME_KEYWORDS:
            raise ValueError(f'Send between 1 and {MAX_VOLUME_KEYWORDS} keywords.')
        return self.respond(keyword_volumes(b, words))

    def write_api(self, c, path, data):
        if path in ('/api/register', '/api/login', '/api/demo'):
            if path == '/api/demo':
                data = {'email': f'demo-{secrets.token_hex(8)}@example.test', 'password': secrets.token_urlsafe(24), 'name': 'Demo workspace'}
            email = text_field(data, 'email', 3, 254).lower()
            password = text_field(data, 'password', 10, 256)
            if '@' not in email or '.' not in email.split('@')[-1]:
                raise ValueError('Enter a valid email address.')
            if path == '/api/login':
                a = c.execute('SELECT * FROM accounts WHERE email=?', (email,)).fetchone()
                stored = a['password'] if a else password_hash('dummy-password', '0'*32)
                if not hmac.compare_digest(password_hash(password, stored.split(':')[0]), stored) or not a:
                    return self.respond({'error': 'Email or password is incorrect.'}, 401)
                aid = a['id']
            else:
                aid = secrets.token_hex(16)
                name = text_field(data, 'name', 2, 80)
                if path == '/api/register' and data.get('plan') not in PLANS:
                    raise ValueError('Choose a plan to continue.')
                c.execute('INSERT INTO accounts(id,email,password,name,plan) VALUES (?,?,?,?,?)', (aid, email, password_hash(password), name, 'demo' if path == '/api/demo' else 'none'))
                if path == '/api/demo':
                    self.seed_workspace(c, aid)   # only the sample explorer gets a sample business; real sign-ups add their own
                chosen = remember_chosen_plan(c, aid, data) if path == '/api/register' else None
                pending_mail = verification.begin(c, aid, email) if path == '/api/register' else None
                extras.attribute_signup(self, c, aid, email, data.get('ref') if path != '/api/google' else '')
            cookie = self.session(c, aid)
            c.commit()
            if path == '/api/register':
                verification.deliver(pending_mail)
            return self.respond({'ok': True, 'chosen': chosen if path == '/api/register' else None}, cookie=cookie)
        if path == '/api/google':
            claims = data['claims']
            email = claims['email'].strip().lower()
            if len(email) > 254:
                raise ValueError('Enter a valid email address.')
            a = c.execute('SELECT * FROM accounts WHERE email=?', (email,)).fetchone()
            if a:
                aid = a['id']
                if not a['password'].startswith('google:'):
                    # Password sign-up never proves ownership of an address; Google just did, so retire any such password and its sessions.
                    c.execute('UPDATE accounts SET password=? WHERE id=?', ('google:' + secrets.token_hex(32), aid))
                    c.execute('DELETE FROM sessions WHERE account_id=?', (aid,))
            else:
                aid = secrets.token_hex(16)
                name = str(claims.get('name') or email.split('@')[0]).strip()[:80]
                if len(name) < 2:
                    name = 'My workspace'
                c.execute('INSERT INTO accounts(id,email,password,name,plan) VALUES (?,?,?,?,?)', (aid, email, 'google:' + secrets.token_hex(32), name, 'none'))
            chosen = remember_chosen_plan(c, aid, data) if (not a or a['plan'] not in PLANS) else None
            if not a:
                extras.attribute_signup(self, c, aid, email, data.get('ref') if path != '/api/google' else '')
            cookie = self.session(c, aid)
            c.commit()
            return self.respond({'ok': True, 'chosen': chosen}, cookie=cookie)
        a = self.account(c)
        if not a:
            return self.respond({'error': 'Please sign in.'}, 401)
        aid = a['id']
        if path == '/api/resend-verification':
            if verification.is_verified(c, aid) or not emailer.enabled():
                return self.respond({'ok': True, 'message': 'Your email is already confirmed.'})
            if not verification.can_resend(c, aid):
                return self.respond({'error': 'Too many emails sent. Try again in an hour.'}, 429)
            pending_mail = verification.begin(c, aid, a['email'])
            c.commit()
            verification.deliver(pending_mail)
            return self.respond({'ok': True, 'message': 'Confirmation email sent to ' + a['email'] + '.'})
        if path == '/api/logout':
            c.execute('DELETE FROM sessions WHERE token=?', (hashlib.sha256(self.token().encode()).hexdigest(),))
            c.commit()
            return self.respond({'ok': True}, cookie='session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0')
        if path == '/api/businesses':
            count = c.execute('SELECT COUNT(*) FROM businesses WHERE account_id=?', (aid,)).fetchone()[0]
            if count >= plan_def(a['plan'])['locations'] and not is_admin(a['email']):
                return self.respond({'error': 'This demo plan has reached its location limit.'}, 403)
            name, address = text_field(data, 'name'), text_field(data, 'address')
            lat, lng = float(data.get('lat', '')), float(data.get('lng', ''))
            if not math.isfinite(lat) or not math.isfinite(lng) or not -85 <= lat <= 85 or not -180 <= lng <= 180:
                raise ValueError('Enter valid coordinates (latitude between -85 and 85).')
            place = data.get('place_id', '')
            if not isinstance(place, str) or len(place) > 256:
                raise ValueError('Invalid place ID.')
            bid = secrets.token_hex(16)
            c.execute('INSERT INTO businesses VALUES (?,?,?,?,?,?,?)', (bid, aid, name, address, lat, lng, place))
            c.commit()
            return self.respond({'id': bid}, 201)
        if path == '/api/location-groups':
            name = text_field(data, 'name', 2, 100)
            ids = data.get('business_ids')
            if not isinstance(ids, list) or not ids or len(ids) > 100 or len(set(ids)) != len(ids):
                raise ValueError('Choose 1–100 distinct locations.')
            owned = c.execute('SELECT COUNT(*) FROM businesses WHERE account_id=? AND id IN ('+','.join('?' for _ in ids)+')', [aid,*ids]).fetchone()[0]
            if owned != len(ids):
                return self.respond({'error': 'Location not found.'}, 404)
            gid = secrets.token_hex(16)
            c.execute('INSERT INTO location_groups VALUES (?,?,?,?)', (gid, aid, name, dt.datetime.now(dt.timezone.utc).isoformat()))
            c.executemany('INSERT INTO location_group_members VALUES (?,?)', [(gid, bid) for bid in ids])
            c.commit()
            return self.respond({'id': gid}, 201)
        if path == '/api/scans':
            b = c.execute('SELECT * FROM businesses WHERE id=? AND account_id=?', (data.get('business_id'), aid)).fetchone()
            if not b:
                return self.respond({'error': 'Business not found.'}, 404)
            keyword = text_field(data, 'keyword', 2, 120)
            platform = data.get('platform', 'google_maps')
            sync_platform_flags(c)
            if platform not in PLATFORMS:
                raise ValueError('Unknown platform.')
            if not PLATFORMS[platform]['live'] and not is_admin(a['email']):
                return self.respond({'error': f'{PLATFORMS[platform]["name"]} is coming soon. No scan was run.'}, 403)
            if PLATFORMS[platform]['kind'] == 'city':
                size, spacing, lat, lng = 1, 0.0, b['lat'], b['lng']
            else:
                size, spacing, lat, lng = scan_config(data,b)
            units = scan_units(platform, size)
            if data.get('mode', 'live') == 'live' and not data.get('fresh'):
                cutoff = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(seconds=CACHE_SECONDS)).isoformat()
                for old in c.execute("SELECT id,created,keyword,spacing,center_lat,center_lng FROM scans WHERE account_id=? AND business_id=? AND platform=? AND size=? AND mode='live' AND status='complete' AND created>? ORDER BY created DESC LIMIT 20", (aid, b['id'], platform, size, cutoff)).fetchall():
                    if old['keyword'].strip().casefold() == keyword.strip().casefold() and abs(float(old['spacing'])-float(spacing)) < 1e-6 and abs(float(old['center_lat'])-lat) < 1e-5 and abs(float(old['center_lng'])-lng) < 1e-5:
                        extras.record_cache_hit(c, platform, size*size, units)
                        return self.respond({'id': old['id'], 'cached': True, 'observed_at': old['created'], 'credits': 0}, 200)
            month = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m')
            used = c.execute('SELECT COALESCE(SUM(credits),0) FROM scans WHERE account_id=? AND created LIKE ?', (aid,month+'%')).fetchone()[0]
            left = credit_status(c, a, used)['left']
            if units > left and not is_admin(a['email']):
                return self.respond({'error': f'Not enough credits: this scan needs {units:,} and you have {left:,} left. Buy more credits, choose a smaller grid or upgrade your plan.'}, 403)
            mode = data.get('mode', 'live')
            if mode not in ('demo', 'live'):
                raise ValueError('Unknown scan mode.')
            if mode == 'live' and not PLATFORMS[platform]['live'] and not (platform in LLM_PLATFORMS and is_admin(a['email'])):
                return self.respond({'error': f'Live {PLATFORMS[platform]["name"]} scans are not connected yet. Choose sample data. No scan was run.'}, 503)
            if mode == 'live':
                if not live_allowed(a):
                    return self.respond({'error': 'Real scans open with a paid plan. Choose sample data, or pick a plan. No scan was run.'}, 403)
                gate = verification.gate(c, a, is_admin(a['email']))
                if gate:
                    return self.respond({'error': gate}, 403)
                if not platform_ready(platform, a):
                    return self.respond({'error': f'Live {PLATFORMS[platform]["name"]} scans need provider keys first. No scan was run.'}, 503)
                if platform == 'google_maps' and not b['place_id']:
                    raise ValueError('A Google listing ID is required to match the exact business.')
                if searchapi.km_between(lat, lng, b['lat'], b['lng']) > MAX_CENTER_KM:
                    raise ValueError('The scan center is far from this business, so no paid lookups were made. Press "Business location" to reset the center.')
                blocked = extras.check_scan_allowed(self, c, a, platform, CITY_RUNS if PLATFORMS[platform]['kind'] == 'city' else size*size)
                if blocked:
                    return self.respond({'error': blocked}, 402)
                running = c.execute("SELECT COUNT(*) FROM scans WHERE status='running' AND created>?", (running_cutoff(),)).fetchone()[0]
                if running >= 2:
                    return self.respond({'error': 'Two scans are already running. Try again when one finishes.'}, 429)
                sid = secrets.token_hex(16)
                base_points = [{'row': 0, 'col': i, 'lat': lat, 'lng': lng, 'run': i + 1} for i in range(CITY_RUNS)] if PLATFORMS[platform]['kind'] == 'city' else grid(lat, lng, size, spacing)
                points = [{**p, 'status': 'pending', 'rank': None, 'competitors': []} for p in base_points]
                created = dt.datetime.now(dt.timezone.utc).isoformat()
                c.execute('INSERT INTO scans(id,account_id,business_id,created,keyword,size,spacing,credits,mode,results,status,center_lat,center_lng,platform) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', (sid,aid,b['id'],created,keyword,size,spacing,units,'live',json.dumps(points),'running',lat,lng,platform))
                added = maybe_autorefill(c, a, used+units)
                c.commit()
                start_background(sid)
                return self.respond({'id': sid, 'refilled': added}, 201)
            sid = self.save_scan(c, aid, b, keyword, size, spacing, (lat,lng), platform=platform)
            added = maybe_autorefill(c, a, used+units)
            c.commit()
            return self.respond({'id': sid, 'refilled': added}, 201)
        if path == '/api/campaigns':
            name = text_field(data, 'name', 2, 100)
            ids, keywords = data.get('business_ids'), data.get('keywords')
            if not isinstance(ids,list) or not 1 <= len(ids) <= MAX_CAMPAIGN_ITEMS or len(set(ids)) != len(ids) or not isinstance(keywords,list) or not 1 <= len(keywords) <= MAX_CAMPAIGN_ITEMS or len(ids)*len(keywords)>MAX_CAMPAIGN_COMBOS:
                raise ValueError(f'Choose 1–{MAX_CAMPAIGN_ITEMS} distinct locations, 1–{MAX_CAMPAIGN_ITEMS} keywords, and at most {MAX_CAMPAIGN_COMBOS} combinations.')
            words = [text_field({'keyword':word},'keyword',2,120) for word in keywords]
            if len(set(w.lower() for w in words)) != len(words):
                raise ValueError('Keywords must be distinct.')
            businesses=[]
            for bid in ids:
                b=c.execute('SELECT * FROM businesses WHERE id=? AND account_id=?',(bid,aid)).fetchone()
                if not b: return self.respond({'error':'Business not found.'},404)
                businesses.append(b)
            size, spacing, _, _ = scan_config(data,businesses[0])
            mode=data.get('mode','demo')
            if mode not in ('demo','live'): raise ValueError('Unknown scan mode.')
            if mode=='live' and verification.gate(c, a, is_admin(a['email'])):
                return self.respond({'error': verification.gate(c, a, is_admin(a['email']))}, 403)
            if mode=='live' and (not live_allowed(a) or not platform_ready('google_maps', a) or any(not b['place_id'] for b in businesses)):
                return self.respond({'error':'Live campaigns need Google Maps lookups connected and a Google listing for every business.'},503)
            count=len(ids)*len(words)*size*size
            month=dt.datetime.now(dt.timezone.utc).strftime('%Y-%m')
            used=c.execute('SELECT COALESCE(SUM(credits),0) FROM scans WHERE account_id=? AND created LIKE ?',(aid,month+'%')).fetchone()[0]
            if count*CREDITS_PER_POINT['google_maps']>credit_status(c, a, used)['left'] and not is_admin(a['email']):
                return self.respond({'error':'Not enough monthly credits for this campaign.'},403)
            if mode=='live' and c.execute("SELECT COUNT(*) FROM scans WHERE status='running' AND created>?", (running_cutoff(),)).fetchone()[0]:
                return self.respond({'error':'Wait for existing live scans to finish before starting a campaign.'},429)
            cid=secrets.token_hex(16); created=dt.datetime.now(dt.timezone.utc).isoformat()
            c.execute('INSERT INTO campaigns VALUES (?,?,?,?)',(cid,aid,name,created))
            jobs=[]; scan_ids=[]
            for b in businesses:
                center=(b['lat'],b['lng'])
                for word in words:
                    if mode=='demo':
                        scan_ids.append(self.save_scan(c,aid,b,word,size,spacing,center,cid))
                    else:
                        sid=secrets.token_hex(16)
                        points=[{**p,'status':'pending','rank':None,'competitors':[]} for p in grid(*center,size,spacing)]
                        c.execute('INSERT INTO scans(id,account_id,business_id,created,keyword,size,spacing,credits,mode,results,status,center_lat,center_lng,campaign_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',(sid,aid,b['id'],created,word,size,spacing,scan_units('google_maps',size),'live',json.dumps(points),'running',*center,cid))
                        jobs.append(sid); scan_ids.append(sid)
            c.commit()
            for sid in jobs: start_background(sid)
            return self.respond({'id':cid,'scan_ids':scan_ids,'credits':count*CREDITS_PER_POINT['google_maps']},201)
        if path == '/api/buy-credits':
            pack = next((k for k in CREDIT_PACKS if k['id'] == data.get('pack')), None)
            if not pack:
                raise ValueError('Unknown credit pack.')
            if live_allowed(a['email']):
                return self.respond({'error': 'Checkout is not connected yet, so no credits were added and nothing was charged.'}, 503)
            add_credits(c, aid, pack)
            c.commit()
            return self.respond({'ok': True, 'message': f'Added {pack["credits"]:,} credits. They roll over until used. Demo purchase: no payment was taken.'})
        if path == '/api/auto-refill':
            if live_allowed(a['email']):
                return self.respond({'error': 'Checkout is not connected yet, so auto-refill cannot be turned on.'}, 503)
            ledger = credit_ledger(c, aid)
            old = ledger.get('auto') or {}
            if data.get('enabled') is True:
                pack = next((k for k in CREDIT_PACKS if k['id'] == data.get('pack')), None)
                below = data.get('below')
                if not pack:
                    raise ValueError('Choose a credit pack to refill with.')
                if type(below) is not int or not 100 * CREDIT_SCALE <= below <= 50000 * CREDIT_SCALE:
                    raise ValueError(f'Choose a refill level between {100 * CREDIT_SCALE:,} and {50000 * CREDIT_SCALE:,} credits.')
                ledger['auto'] = {'enabled': True, 'below': below, 'pack': pack['id'], 'month': old.get('month'), 'count': old.get('count', 0)}
                message = f'Auto-refill is on. When you have fewer than {below:,} credits left, {pack["credits"]:,} credits are added (checked each time you run a scan, at most {MAX_AUTO_REFILLS} times a month).'
            else:
                ledger['auto'] = {**old, 'enabled': False}
                message = 'Auto-refill is off.'
            save_ledger(c, aid, ledger)
            c.commit()
            return self.respond({'ok': True, 'message': message})
        if path == '/api/checkout':
            return stripe_billing.checkout(self, c, a, aid, data, PLANS, CREDIT_PACKS)
        if path == '/api/billing-portal':
            return stripe_billing.portal(self, c, a, aid)
        if stripe_billing.enabled() and path in ('/api/demo-plan', '/api/buy-credits', '/api/auto-refill'):
            return self.respond({'error': 'Use the checkout buttons: demo purchases are turned off now that payments are connected.'}, 403)
        if path == '/api/demo-plan':
            if provider.configured():
                return self.respond({'error': 'Plan switching is disabled while real scans are enabled. Payment integration is not yet configured.'}, 403)
            plan = data.get('plan')
            if not isinstance(plan, str) or plan not in PLANS:
                raise ValueError('Unknown plan.')
            interval = data.get('interval', 'monthly')
            if interval not in ('monthly', 'annual'):
                raise ValueError('Unknown billing interval.')
            before = billing_of(c, aid)
            c.execute('UPDATE accounts SET plan=? WHERE id=?', (plan, aid))
            if interval != before['interval'] or plan != a['plan'] or not before['since']:
                c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET created=excluded.created, results=excluded.results',
                          ('billing:' + aid, time.time(), json.dumps({'interval': interval, 'since': dt.datetime.now(dt.timezone.utc).isoformat()})))
                extras.record_payment(c, aid, PLANS[plan]['annual_price'] if interval == 'annual' else PLANS[plan]['price'], 'plan-' + interval, 12 if interval == 'annual' else 1)
            c.commit()
            return self.respond({'ok': True, 'message': f'Demo plan updated ({interval}). No payment was taken.'})
        handled = extras.handle_post(self, c, a, aid, path, data)
        if handled is not None:
            return handled
        return self.respond({'error': 'Not found.'}, 404)

    def stripe_webhook(self):
        secret = os.environ.get('STRIPE_WEBHOOK_SECRET', '')
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 1048576:
                return self.respond({'error': 'Invalid request size.'}, 400)
            raw = self.rfile.read(length)
        except ValueError:
            return self.respond({'error': 'Invalid request.'}, 400)
        if not secret or not stripe_billing.verify(raw, self.headers.get('Stripe-Signature', ''), secret):
            return self.respond({'error': 'Bad signature.'}, 400)
        try:
            event = json.loads(raw)
            with connect() as c:
                c.execute('BEGIN IMMEDIATE')
                key = 'stripeevt:' + str(event.get('id'))
                if c.execute('SELECT 1 FROM serp_cache WHERE key=?', (key,)).fetchone():
                    return self.respond({'ok': True, 'duplicate': True})
                note = stripe_billing.handle_event(c, extras.SERVER, extras, event)
                c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?)', (key, time.time(), json.dumps({'type': event.get('type'), 'note': note})))
                c.commit()
            return self.respond({'ok': True, 'note': note})
        except ValueError as e:
            return self.respond({'error': str(e)}, 500)   # Stripe retries non-2xx responses
        except Exception:
            return self.respond({'error': 'Could not process the event.'}, 500)

    def seed_workspace(self, c, aid):
        bid = secrets.token_hex(16)
        c.execute('INSERT INTO businesses VALUES (?,?,?,?,?,?,?)', (bid, aid, 'Juniper Dental (sample)', 'West Village, New York · fictional business', 40.7353, -74.0038, ''))
        b = c.execute('SELECT * FROM businesses WHERE id=?', (bid,)).fetchone()
        self.save_scan(c, aid, b, 'dentist near me', 7, 0.6, free=True)

    def save_scan(self, c, aid, b, keyword, size, spacing, center=None, campaign_id=None, platform='google_maps', free=False):
        sid = secrets.token_hex(16)
        center=center or (b['lat'],b['lng'])
        results = demo_results(b, keyword, size, spacing, center, platform)
        credits = 0 if free else scan_units(platform, size)   # the sample scan every demo workspace starts with costs nothing
        created = dt.datetime.now(dt.timezone.utc).isoformat()
        c.execute('INSERT INTO scans(id,account_id,business_id,created,keyword,size,spacing,credits,mode,results,center_lat,center_lng,campaign_id,platform) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', (sid, aid, b['id'], created, keyword, size, spacing, credits, 'demo', json.dumps(results), *center, campaign_id, platform))
        return sid

if os.environ.get('VERCEL'):
    initialize()

if __name__ == '__main__':
    initialize()
    port = int(os.environ.get('PORT', '8765'))
    print(f'Gridlocal demo: http://127.0.0.1:{port}', flush=True)
    ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()

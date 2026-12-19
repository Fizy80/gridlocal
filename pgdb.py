"""Postgres (Neon) adapter. Exposes the small slice of the sqlite3 API that server.py uses, so the same
handler code runs on SQLite locally and on Postgres in production. Needs only the pure-Python pg8000 driver."""
import re
import ssl
from urllib.parse import urlparse, unquote, parse_qs

import pg8000.dbapi as pg

SCHEMA_LOCK_ID = 727274


class IntegrityError(Exception):
    pass


class Row(tuple):
    """Behaves like sqlite3.Row: row[0], row['name'], dict(row)."""
    def __new__(cls, values, names):
        row = super().__new__(cls, values)
        row._names = names
        return row

    def __getitem__(self, key):
        if isinstance(key, str):
            return tuple.__getitem__(self, self._names.index(key))
        return tuple.__getitem__(self, key)

    def keys(self):
        return list(self._names)


class Result:
    def __init__(self, rows):
        self.rows = rows

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def fetchall(self):
        return list(self.rows)

    def __iter__(self):
        return iter(self.rows)


def translate(sql):
    # Literal % must be doubled for the driver. sqlite's implicit rowid becomes the explicit seq column.
    sql = sql.replace('%', '%%').replace('?', '%s')
    return re.sub(r'\browid\b', 'seq', sql)


class Connection:
    def __init__(self, url):
        parts = urlparse(url)
        query = parse_qs(parts.query)
        host = parts.hostname or 'localhost'
        local = host in ('localhost', '127.0.0.1', '::1')
        use_ssl = not local and query.get('sslmode', ['require'])[0] != 'disable'
        self.conn = pg.connect(user=unquote(parts.username or ''), password=unquote(parts.password or '') or None,
                               host=host, port=parts.port or 5432, database=(parts.path or '/').lstrip('/') or None,
                               ssl_context=ssl.create_default_context() if use_ssl else None, timeout=25)

    def execute(self, sql, params=()):
        if sql.lstrip().upper().startswith('BEGIN'):
            # SQLite's BEGIN IMMEDIATE serialized writers; a transaction-level advisory lock does the same here.
            sql, params = 'SELECT pg_advisory_xact_lock(%d)' % SCHEMA_LOCK_ID, ()
        else:
            sql = translate(sql)
        cur = self.conn.cursor()
        try:
            cur.execute(sql, tuple(params))
            if cur.description is None:
                return Result([])
            names = [d[0].decode() if isinstance(d[0], bytes) else d[0] for d in cur.description]
            return Result([Row(r, names) for r in cur.fetchall()])
        except pg.Error as e:
            detail = e.args[0] if e.args and isinstance(e.args[0], dict) else {}
            if str(detail.get('C', '')).startswith('23'):
                raise IntegrityError(str(detail.get('M') or e)) from e
            raise
        finally:
            cur.close()

    def executemany(self, sql, rows):
        for params in rows:
            self.execute(sql, params)

    def commit(self):
        self.conn.commit()

    def rollback(self):
        try:
            self.conn.rollback()
        except Exception:
            pass

    def close(self):
        try:
            self.conn.close()
        except Exception:
            pass


def connect(url):
    return Connection(url)


SCHEMA = [
    '''CREATE TABLE IF NOT EXISTS accounts (
         id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
         name TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'starter')''',
    '''CREATE TABLE IF NOT EXISTS sessions (
         token TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), expires DOUBLE PRECISION NOT NULL)''',
    '''CREATE TABLE IF NOT EXISTS businesses (
         id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
         name TEXT NOT NULL, address TEXT NOT NULL, lat DOUBLE PRECISION NOT NULL, lng DOUBLE PRECISION NOT NULL,
         place_id TEXT NOT NULL, seq BIGSERIAL)''',
    '''CREATE TABLE IF NOT EXISTS scans (
         id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
         business_id TEXT NOT NULL REFERENCES businesses(id), created TEXT NOT NULL,
         keyword TEXT NOT NULL, size INTEGER NOT NULL, spacing DOUBLE PRECISION NOT NULL,
         credits INTEGER NOT NULL, mode TEXT NOT NULL, results TEXT NOT NULL,
         status TEXT NOT NULL DEFAULT 'complete', cost DOUBLE PRECISION NOT NULL DEFAULT 0,
         center_lat DOUBLE PRECISION, center_lng DOUBLE PRECISION, campaign_id TEXT,
         platform TEXT NOT NULL DEFAULT 'google_maps')''',
    'ALTER TABLE scans ADD COLUMN IF NOT EXISTS lease_token TEXT',
    'ALTER TABLE scans ADD COLUMN IF NOT EXISTS lease_until DOUBLE PRECISION',
    'CREATE INDEX IF NOT EXISTS account_scans ON scans(account_id, created)',
    '''CREATE TABLE IF NOT EXISTS campaigns (id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
         name TEXT NOT NULL, created TEXT NOT NULL)''',
    '''CREATE TABLE IF NOT EXISTS serp_cache (key TEXT PRIMARY KEY, created DOUBLE PRECISION NOT NULL, results TEXT NOT NULL)''',
    '''CREATE TABLE IF NOT EXISTS location_groups (id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
         name TEXT NOT NULL, created TEXT NOT NULL)''',
    '''CREATE TABLE IF NOT EXISTS location_group_members (group_id TEXT NOT NULL REFERENCES location_groups(id),
         business_id TEXT NOT NULL REFERENCES businesses(id), PRIMARY KEY(group_id, business_id))''',
]


def create_schema(conn):
    """Idempotent. The advisory lock stops two cold-starting instances from racing on CREATE TABLE."""
    conn.execute('BEGIN IMMEDIATE')
    cur = conn.conn.cursor()
    try:
        for statement in SCHEMA:
            cur.execute(statement)
    finally:
        cur.close()

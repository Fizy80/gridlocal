"""Email verification for password sign-ups.

Only active when email sending is configured (emailer.enabled()). Accounts with no record (every account created before this,
and Google sign-ups, whose address Google already proved) count as verified. Stored in the serp_cache key/value table:
  verify:<aid>        {'verified': bool, 'email': ..., 'sent': [timestamps]}
  verifytok:<sha256>  {'aid': ..., 'exp': ...}
"""
import hashlib
import json
import secrets
import time

import emailer

TOKEN_HOURS = 48
RESENDS_PER_HOUR = 3


def _get(c, key):
    row = c.execute('SELECT results FROM serp_cache WHERE key=?', (key,)).fetchone()
    try:
        return json.loads(row['results']) if row else None
    except Exception:
        return None


def _put(c, key, value):
    c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET created=excluded.created, results=excluded.results',
              (key, time.time(), json.dumps(value)))


def is_verified(c, aid):
    rec = _get(c, 'verify:' + aid)
    return rec is None or bool(rec.get('verified'))


def begin(c, aid, email):
    """Create a fresh link for a new password account. Returns (email, link) to send after the transaction commits, or None."""
    if not emailer.enabled():
        return None
    token = secrets.token_urlsafe(32)
    now = time.time()
    rec = _get(c, 'verify:' + aid) or {'verified': False, 'email': email, 'sent': []}
    rec['sent'] = [t for t in rec.get('sent', []) if now - t < 3600]
    rec['sent'].append(now)
    _put(c, 'verify:' + aid, rec)
    _put(c, 'verifytok:' + hashlib.sha256(token.encode()).hexdigest(), {'aid': aid, 'exp': now + TOKEN_HOURS * 3600})
    return email, f'{emailer.site_url()}/verify?token={token}'


def can_resend(c, aid):
    rec = _get(c, 'verify:' + aid)
    if not rec or rec.get('verified'):
        return False
    now = time.time()
    return len([t for t in rec.get('sent', []) if now - t < 3600]) < RESENDS_PER_HOUR


def deliver(pending):
    if not pending:
        return False
    to, link = pending
    html = (f'<p>Welcome to Gridlocal.</p><p>Confirm your email address to unlock real ranking scans: '
            f'<a href="{link}">Confirm my email</a></p><p>This link works for {TOKEN_HOURS} hours. If you did not create a Gridlocal account, ignore this email.</p>')
    return emailer.send(to, 'Confirm your Gridlocal email', html)


def confirm(c, token):
    """Mark the account behind this token verified. Returns True on success."""
    if not token or len(token) > 100:
        return False
    key = 'verifytok:' + hashlib.sha256(token.encode()).hexdigest()
    tok = _get(c, key)
    if not tok or tok.get('exp', 0) < time.time():
        return False
    rec = _get(c, 'verify:' + tok['aid']) or {'sent': []}
    rec['verified'] = True
    _put(c, 'verify:' + tok['aid'], rec)
    c.execute('DELETE FROM serp_cache WHERE key=?', (key,))
    return True


def gate(c, account, is_admin):
    """Message to show when this account may not run real scans yet, else None."""
    if is_admin or not emailer.enabled() or is_verified(c, account['id']):
        return None
    return 'Confirm your email address to run real scans. We sent you a link; use Resend on the banner if it did not arrive. No scan was run.'

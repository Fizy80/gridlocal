"""Transactional email over Resend's REST API. Dormant until RESEND_API_KEY and EMAIL_FROM are set in Vercel.
EMAIL_FROM must be an address on a domain verified in Resend, for example "Gridlocal <hello@gridlocal.ai>"."""
import json
import os
import urllib.error
import urllib.request


def enabled():
    return bool(os.environ.get('RESEND_API_KEY') and os.environ.get('EMAIL_FROM'))


def site_url():
    return os.environ.get('SITE_URL', 'https://gridlocal-demo.vercel.app').rstrip('/')


def send(to, subject, html):
    """Send one email. Returns True when Resend accepted it. Never raises, so a mail outage cannot break sign-up."""
    if not enabled():
        return False
    url = os.environ.get('RESEND_API_URL', 'https://api.resend.com/emails')
    body = json.dumps({'from': os.environ['EMAIL_FROM'], 'to': [to], 'subject': subject, 'html': html}).encode()
    req = urllib.request.Request(url, data=body, method='POST', headers={
        'Authorization': 'Bearer ' + os.environ['RESEND_API_KEY'], 'Content-Type': 'application/json', 'User-Agent': 'gridlocal/1.0'})
    try:
        with urllib.request.urlopen(req, timeout=10):
            return True
    except (urllib.error.URLError, OSError, ValueError):
        return False

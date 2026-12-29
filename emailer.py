"""Transactional email over Brevo's or Resend's REST API. Dormant until BREVO_API_KEY (or RESEND_API_KEY) and EMAIL_FROM are set in Vercel.
EMAIL_FROM must be an address on a domain verified with that provider, for example "Gridlocal <hello@gridlocal.ai>"."""
import json
import os
import re
import urllib.error
import urllib.request


def _provider():
    """Brevo when BREVO_API_KEY is set, otherwise Resend. Both need EMAIL_FROM on a domain verified with that provider."""
    if os.environ.get('BREVO_API_KEY'):
        return 'brevo'
    return 'resend' if os.environ.get('RESEND_API_KEY') else None


def enabled():
    return bool(_provider() and os.environ.get('EMAIL_FROM'))


def site_url():
    return os.environ.get('SITE_URL', 'https://gridlocal-demo.vercel.app').rstrip('/')


def _sender():
    """EMAIL_FROM is 'Name <address>' or just an address."""
    m = re.match(r'^\s*(?:"?([^"<]*?)"?\s*)?<([^>]+)>\s*$', os.environ['EMAIL_FROM'])
    return (m.group(1).strip() or 'Gridlocal', m.group(2).strip()) if m else ('Gridlocal', os.environ['EMAIL_FROM'].strip())


def send(to, subject, html):
    """Send one email. Returns True when the provider accepted it. Never raises, so a mail outage cannot break sign-up."""
    prov = _provider()
    if not prov or not os.environ.get('EMAIL_FROM'):
        return False
    if prov == 'brevo':
        url = os.environ.get('BREVO_API_URL', 'https://api.brevo.com/v3/smtp/email')
        name, addr = _sender()
        body = json.dumps({'sender': {'name': name, 'email': addr}, 'to': [{'email': to}], 'subject': subject, 'htmlContent': html}).encode()
        headers = {'api-key': os.environ['BREVO_API_KEY'], 'Content-Type': 'application/json', 'Accept': 'application/json', 'User-Agent': 'gridlocal/1.0'}
    else:
        url = os.environ.get('RESEND_API_URL', 'https://api.resend.com/emails')
        body = json.dumps({'from': os.environ['EMAIL_FROM'], 'to': [to], 'subject': subject, 'html': html}).encode()
        headers = {'Authorization': 'Bearer ' + os.environ['RESEND_API_KEY'], 'Content-Type': 'application/json', 'User-Agent': 'gridlocal/1.0'}
    req = urllib.request.Request(url, data=body, method='POST', headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=10):
            return True
    except (urllib.error.URLError, OSError, ValueError):
        return False

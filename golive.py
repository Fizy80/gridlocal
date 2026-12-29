"""Admin go-live checklist. Checks what can be detected from the running app (keys, switches, Stripe mode) and keeps owner
tick-boxes for what only a person can confirm. It reads and records; it never changes Stripe, keys or switches except the
tick-boxes (serp_cache golive:ok:<id>) and, through freescan, the free-check switch the owner sets in the same tab."""
import json
import os
import time

import extras
import freescan
import google_gsc

MANUAL = [
    ('stripe_test_buy', 'Make one test purchase', 'In Stripe test mode, buy a plan with card 4242 4242 4242 4242 and confirm the plan and credits change.'),
    ('ct_signup', 'Sign up as a new customer', 'On the live site, create an account with a real email, pick a plan and finish checkout.'),
    ('ct_verify', 'Receive the verification email', 'The email arrives, the link works, and you land back in the app.'),
    ('ct_business', 'Add a business', 'Search for a business, pick it from the suggestions and save it.'),
    ('ct_scan', 'Run the first real 7x7 scan', 'The scan completes, credits drop by 98, and the grid shows real ranks.'),
    ('ct_report', 'Open the shared client report', 'Create a client report link in the Agency tab and open it in a private window.'),
]


def _flag(name):
    return bool(os.environ.get(name))


def items(handler, c):
    srv = extras._server(handler)
    manual = {m['id']: m for m in [{'id': k} for k, _, _ in MANUAL]}
    done = {row['key'][len('golive:ok:'):]: json.loads(row['results']) for row in c.execute("SELECT key, results FROM serp_cache WHERE key LIKE 'golive:ok:%'").fetchall()}
    llm_ran = bool(c.execute("SELECT 1 FROM serp_cache WHERE key LIKE 'llmtest:%' LIMIT 1").fetchone())
    srv.sync_platform_flags(c, True)
    ai_on = [p for p in srv.LLM_PLATFORMS if srv.PLATFORMS[p]['live']]
    stripe_on = srv.stripe_billing.enabled()
    live_mode = stripe_on and not srv.stripe_billing.test_mode()
    fs = freescan.config(c)
    def it(id, group, title, ok, detail, how='', owner_go=False, optional=False):
        return {'id': id, 'group': group, 'title': title, 'status': 'ok' if ok else ('optional' if optional else 'todo'), 'detail': detail, 'how': how, 'owner_go': owner_go}
    out = [
        it('dfs', 'Scans', 'Google Maps and AI lookups connected (DataForSEO)', srv.provider.configured(), 'DataForSEO login and password are set.' if srv.provider.configured() else 'No DataForSEO keys found.', 'Add DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD in Vercel.'),
        it('searchapi', 'Scans', 'Apple Maps lookups connected (SearchApi)', srv.searchapi.configured(), 'SearchApi key is set.' if srv.searchapi.configured() else 'No SearchApi key. Apple Maps stays unavailable.', 'Add SEARCHAPI_API_KEY in Vercel.', optional=True),
        it('llmtest', 'Scans', 'Run the AI platform test (about $0.015)', llm_ran, 'The test has been started at least once.' if llm_ran else 'Never run, so ChatGPT and Gemini are unproven.', 'Admin > AI platform test > Start test, then Check results after a few minutes.'),
        it('llmlive', 'Scans', 'Turn on ChatGPT and Gemini for customers', bool(ai_on), 'On for: ' + ', '.join(srv.PLATFORMS[p]['name'] for p in ai_on) if ai_on else 'Both show "Coming soon" to customers.', 'After the test looks right: AI platform test > Customer availability > Turn on.', optional=True),
        it('stripe_keys', 'Payments', 'Stripe connected', stripe_on, 'Stripe key is set (%s mode).' % ('live' if live_mode else 'test') if stripe_on else 'No Stripe key.', 'See the Stripe notes: STRIPE_SECRET_KEY in Vercel.'),
        it('stripe_hook', 'Payments', 'Stripe webhook secret set', _flag('STRIPE_WEBHOOK_SECRET'), 'STRIPE_WEBHOOK_SECRET is set.' if _flag('STRIPE_WEBHOOK_SECRET') else 'Missing, so paid plans would never activate.', 'Add STRIPE_WEBHOOK_SECRET in Vercel.'),
        it('stripe_live', 'Payments', 'Switch Stripe to live mode', live_mode, 'Stripe is in live mode.' if live_mode else 'Stripe is in test mode. Real card charges are off.', 'Needs live prices, a live webhook and a live key. Only after Hafiz gives an explicit go-ahead. Nothing here changes it.', owner_go=True),
        it('real_scans', 'Payments', 'Real scans open to paying customers', srv.customer_live_open(), 'Customers get real lookups.' if srv.customer_live_open() else 'Customers still get sample scans. This opens by itself when Stripe is in live mode.', '', owner_go=True),
        it('email', 'Trust', 'Email sending set up (Brevo or Resend)', srv.emailer.enabled(), 'Verification and report emails can be sent.' if srv.emailer.enabled() else 'Off, so sign-ups cannot verify and no report emails go out.', 'Verify the gridlocal.ai domain in Brevo (or Resend), then add BREVO_API_KEY (or RESEND_API_KEY) and EMAIL_FROM in Vercel.'),
        it('support', 'Trust', 'Support email shown on privacy and terms pages', _flag('SUPPORT_EMAIL'), 'SUPPORT_EMAIL is set.' if _flag('SUPPORT_EMAIL') else 'Not set.', 'Add SUPPORT_EMAIL in Vercel.', optional=True),
        it('cron', 'Trust', 'Scheduled scans protected (CRON_SECRET)', _flag('CRON_SECRET'), 'CRON_SECRET is set.' if _flag('CRON_SECRET') else 'Not set. The cron route only runs due schedules, which is safe but open.', 'Add CRON_SECRET in Vercel.', optional=True),
        it('google', 'Growth', 'Google sign-in and Search Console keys', google_gsc.configured(), 'Search Console is configured.' if google_gsc.configured() else 'Search Console features stay hidden.', 'Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and TOKEN_ENCRYPTION_KEY in Vercel.', optional=True),
        it('freescan', 'Growth', 'Free live 7x7 check open to visitors', fs['enabled'] and srv.emailer.enabled(), 'On, cap %d a day (about $%.2f)' % (fs['daily_cap'], fs['daily_cap'] * 0.098) if fs['enabled'] else ('Switched on but closed: email sending is not set up, and visitors must confirm by email.' if fs['enabled'] else 'Off. Visitors cannot run a free check.'), 'Switch it on in the box below.', optional=True),
    ]
    for k, title, how in MANUAL:
        ok = bool(done.get(k, {}).get('done'))
        out.append({'id': k, 'group': 'Click-test' if k.startswith('ct_') else 'Payments', 'title': title, 'status': 'ok' if ok else 'manual', 'detail': ('Confirmed ' + done[k].get('at', '')) if ok else 'Tick when you have done it.', 'how': how, 'owner_go': False, 'manual': True})
    return out


def state(handler, c):
    rows = items(handler, c)
    need = [r for r in rows if r['status'] in ('todo', 'manual')]
    return {'items': rows, 'open': len(need), 'ready': not need, 'free_scan': freescan.admin_state(c)}


def tick(handler, c, data):
    ids = {k for k, _, _ in MANUAL}
    k = (data or {}).get('id')
    if k not in ids:
        raise ValueError('Unknown step.')
    if (data or {}).get('done'):
        c.execute('INSERT INTO serp_cache(key,created,results) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET created=excluded.created, results=excluded.results',
                  ('golive:ok:' + k, time.time(), json.dumps({'done': True, 'at': time.strftime('%Y-%m-%d', time.gmtime())})))
    else:
        c.execute('DELETE FROM serp_cache WHERE key=?', ('golive:ok:' + k,))
    c.commit()
    return state(handler, c)

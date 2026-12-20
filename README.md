# Gridlocal

Geo-grid local rank tracker (Python `BaseHTTPRequestHandler` app on Vercel, Neon Postgres storage).

- `server.py` is the Vercel entry (must keep `class Handler(BaseHTTPRequestHandler)`); `static/` is served at the site root.
- Secrets live only in Vercel environment variables (DataForSEO login/password, Google Maps key, `DATABASE_URL`, `GRIDLOCAL_LIVE_EMAILS`, Google client ID). Never commit them.

Auto-deploy check: pushes to main deploy to production on Vercel.

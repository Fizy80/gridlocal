// Public white-label report page. Reads /api/public-report/<token>; no sign-in and no account details are exposed.
(async () => {
 const app = document.getElementById('app');
 const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
 const token = location.pathname.split('/').filter(Boolean).pop();
 let d;
 try {
  const r = await fetch('/api/public-report/' + encodeURIComponent(token));
  d = await r.json();
  if (!r.ok) throw Error(d.error || 'This report is not available.');
 } catch (x) { app.innerHTML = `<div class="card"><h1>Report unavailable</h1><p class="sub">${esc(x.message)}</p></div>`; return; }
 if (/^#[0-9a-fA-F]{6}$/.test(d.brand.color)) document.documentElement.style.setProperty('--brand', d.brand.color);
 const L = d.latest, demo = L.mode !== 'live';
 document.title = `${d.business.name} · ${d.keyword} · ranking report`;
 const color = r => !r ? '#c9ccd1' : r <= 3 ? '#2e9e57' : r <= 10 ? '#e0a81c' : '#d9503f';
 // Grid map: points plotted by coordinates.
 const pts = L.points.filter(p => p.lat != null && p.lng != null);
 let map = '';
 if (pts.length) {
  const la = pts.map(p => p.lat), ln = pts.map(p => p.lng), minLa = Math.min(...la), maxLa = Math.max(...la), minLn = Math.min(...ln), maxLn = Math.max(...ln);
  const W = 560, H = 440, pad = 40, sx = (maxLn - minLn) || 1, sy = (maxLa - minLa) || 1, k = Math.min((W - 2 * pad) / sx, (H - 2 * pad) / sy);
  const cx = v => W / 2 + (v - (minLn + maxLn) / 2) * k, cy = v => H / 2 - (v - (minLa + maxLa) / 2) * k;
  const rad = Math.max(12, Math.min(26, 240 / L.size));
  map = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Ranking grid"><rect width="${W}" height="${H}" rx="12" fill="#eef1f4"/>${pts.map(p => `<circle cx="${cx(p.lng).toFixed(1)}" cy="${cy(p.lat).toFixed(1)}" r="${rad}" fill="${color(p.rank)}"/><text x="${cx(p.lng).toFixed(1)}" y="${(cy(p.lat) + 5).toFixed(1)}" text-anchor="middle" font-size="${rad > 16 ? 14 : 11}" font-weight="700" fill="#fff">${p.rank || '–'}</text>`).join('')}</svg>
  <div class="legend"><span><i style="background:#2e9e57"></i>Top 3</span><span><i style="background:#e0a81c"></i>4 to 10</span><span><i style="background:#d9503f"></i>11 or lower</span><span><i style="background:#c9ccd1"></i>Not found</span></div>`;
 }
 // Trend line of average rank across past scans.
 let trend = '';
 const h = d.history.filter(x => x.avg != null);
 if (h.length > 1) {
  const W = 560, H = 160, pad = 28, max = Math.max(...h.map(x => x.avg), 5), x = i => pad + i * (W - 2 * pad) / (h.length - 1), y = v => pad + (v / max) * (H - 2 * pad);
  trend = `<div class="card"><b>Average rank over time</b> <small>(lower is better)</small><svg viewBox="0 0 ${W} ${H}"><polyline fill="none" stroke="var(--brand)" stroke-width="3" points="${h.map((p, i) => x(i).toFixed(1) + ',' + y(p.avg).toFixed(1)).join(' ')}"/>${h.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p.avg).toFixed(1)}" r="4" fill="var(--brand)"/>`).join('')}<text x="${pad}" y="14" font-size="11" fill="#5b6068">${new Date(h[0].created).toLocaleDateString()}</text><text x="${W - pad}" y="14" font-size="11" text-anchor="end" fill="#5b6068">${new Date(h[h.length - 1].created).toLocaleDateString()}</text></svg></div>`;
 }
 const head = `<header>${d.brand.logo ? `<img src="${esc(d.brand.logo)}" alt="">` : ''}<b>${esc(d.brand.name || 'Local ranking report')}</b></header>`;
 app.innerHTML = `${head}<h1>${esc(d.business.name)}</h1><p class="sub">${esc(d.business.address)}<br>“${esc(d.keyword)}” on ${esc(d.platform)} · scanned ${new Date(L.created).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}</p>
  ${demo ? '<div class="notice">Sample data: these rankings are illustrative, not real search results.</div>' : ''}
  <div class="card"><div class="stats"><div><small>Average rank</small><b>${L.avg ?? '–'}</b></div><div><small>Top-3 coverage</small><b>${L.top3 == null ? '–' : L.top3 + '%'}</b></div><div><small>Spots where found</small><b>${L.found}/${L.total}</b></div></div></div>
  <div class="card">${map || '<p>No map points available.</p>'}</div>${trend}
  <p class="noprint" style="text-align:center"><button id="pr">Save as PDF / Print</button></p>
  <footer>${d.brand.footer ? esc(d.brand.footer) + '<br>' : ''}Prepared by ${esc(d.brand.name || 'your agency')}</footer>`;
 document.getElementById('pr').addEventListener('click', () => window.print());
})();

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
 function whyNote() {
  if (d.scans.length < 2) return '';
  const A = d.scans[d.scans.length - 2], B = d.scans[d.scans.length - 1], key = p => p.row != null ? p.row + ',' + p.col : p.lat + ',' + p.lng, am = new Map(A.points.map(p => [key(p), p.rank]));
  const pos = [], ch = []; const lats = B.points.map(p => p.lat), lngs = B.points.map(p => p.lng), cla = (Math.min(...lats) + Math.max(...lats)) / 2, cln = (Math.min(...lngs) + Math.max(...lngs)) / 2;
  B.points.forEach(p => { if (!am.has(key(p))) return; const x = am.get(key(p)) ?? 99, y = p.rank ?? 99; if (x !== y) ch.push({ p, up: y < x, size: Math.abs(x - y) }); });
  if (!ch.length) return 'Rankings are the same as last time in every spot we checked.';
  const ups = ch.filter(c => c.up), downs = ch.filter(c => !c.up), main = ups.length >= downs.length ? ups : downs, dir = main === ups ? 'improved' : 'slipped';
  const area = list => { const n = list.filter(c => c.p.lat > cla + 1e-9).length, s = list.filter(c => c.p.lat < cla - 1e-9).length, e = list.filter(c => c.p.lng > cln + 1e-9).length, w = list.filter(c => c.p.lng < cln - 1e-9).length; const ns = n > s * 1.5 ? 'north' : s > n * 1.5 ? 'south' : '', ew = e > w * 1.5 ? 'east' : w > e * 1.5 ? 'west' : ''; return ns && ew ? ns + '-' + ew : ns || ew || 'across'; };
  const where = area(main), total = B.points.length;
  let t = `${main.length} of ${total} spots ${dir}` + (where === 'across' ? ', spread across the whole area' : `, mostly in the ${where} part of the grid`) + '.';
  const other = main === ups ? downs : ups; if (other.length) t += ` ${other.length} ${main === ups ? 'slipped' : 'improved'}.`;
  const big = main.slice().sort((a, b) => b.size - a.size)[0]; if (big && big.size >= 3) t += ` The biggest move was ${big.size} places.`;
  return t + (main === ups ? ' Good signs like this usually come from stronger reviews, fresher profile activity or nearby competitors dropping back.' : ' Slips like this are often caused by a competitor gaining reviews or activity nearby, so it is worth checking who moved up.');
 }
 function reachCard() {
  const x = d.reach; if (!x || !x.homes) return '';
  const n = v => Math.round(v).toLocaleString(), t = d.reach_trend || [];
  const trend = t.length > 1 ? `<p style="margin:8px 0 0;font-size:13px;color:#3a3f46">Homes reached: ${t.map(p => `${new Date(p.created).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} <b>${n(p.homes_top3)}</b>`).join(' → ')}</p>` : '';
  return `<div class="card" style="border-left:6px solid var(--brand)"><b>Homes reached</b><p style="margin:8px 0 0;font-size:18px">You show in the top 3 for about <b>${n(x.homes_top3)}</b> of <b>${n(x.homes)}</b> homes in this area (<b>${x.pct_top3 ?? 0}%</b> of the ${n(x.people)} people)${demo ? ' <small>(sample rankings)</small>' : ''}.</p>${trend}
   <p style="margin:8px 0 0;font-size:12.5px;color:#5b6068">Population from WorldPop 100 m estimates (2025). Homes are estimated as people divided by 2.5.</p></div>`;
 }
 function aiGapCard() {
  const g = d.ai_gap; if (!g || !g.length) return '';
  const rows = g.map(x => `<li><b>${esc(x.platform)}</b>: named in the AI answer at ${x.ai_named} of ${x.compared} spots. ${x.maps_top3 ? `You are top 3 on the map at ${x.maps_top3} spots, and ${x.gap} of those are not named by ${esc(x.platform)} (scanned ${new Date(x.created).toLocaleDateString()}).` : 'You are not top 3 on the map at any compared spot yet.'}</li>`).join('');
  const total = g.reduce((n, x) => n + x.gap, 0);
  return `<div class="card" style="border-left:6px solid ${total ? '#e0932f' : '#2e9e57'}"><b>Map ranking vs AI answers</b><ul style="margin:8px 0 0 18px;font-size:14px">${rows}</ul><p style="margin:8px 0 0;font-size:12.5px;color:#5b6068">AI answers name businesses instead of ranking them, so a map win does not always carry over. Spots where you win the map but are not named are the next ones to work on.</p></div>`;
 }
 function napCard() {
  const n = d.nap; if (!n || !n.checks.length) return '';
  const bad = n.checks.filter(c => c.status === 'mismatch'), icon = { match: '✅', mismatch: '⚠️', not_found: '❔' };
  return `<div class="card" style="border-left:6px solid ${bad.length ? '#d9503f' : '#2e9e57'}"><b>Profile consistency</b> <small>(checked ${new Date(n.checked).toLocaleDateString()})</small><p style="margin:6px 0 0;font-size:14px">${bad.length ? `${bad.length} detail${bad.length === 1 ? '' : 's'} on the website differ${bad.length === 1 ? 's' : ''} from the Google profile. Fixing these helps rankings.` : 'The Google profile and the website show the same details.'}</p>
   <ul style="margin:8px 0 0 18px;font-size:13.5px">${n.checks.map(c => `<li>${icon[c.status] || ''} ${esc(c.item)}: ${esc(c.message)}</li>`).join('')}</ul></div>`;
 }
 function meterCard() {
  const m = d.meter; if (!m) return '';
  const money = n => '$' + n.toLocaleString();
  return `<div class="card" style="border-left:6px solid #d9503f"><b>What this visibility is costing</b><p style="margin:8px 0 0;font-size:15px">Your business is hard to find in <b>${m.invisible_pct}%</b> of the area customers search from. That is an estimated <b>${m.missed_low}–${m.missed_high}</b> missed quote requests a month, worth roughly <b>${money(m.revenue_low)}–${money(m.revenue_high)}</b> in jobs${demo ? ' (sample data)' : ''}.</p>
   <p style="margin:8px 0 0;font-size:12.5px;color:#5b6068">Estimate based on ${m.monthly_leads} quote requests a month at full visibility, an average job of ${money(m.job_value)} and a ${m.close_rate}% close rate. Spots in the top 3 count as won, ranks 4 to 10 as half won${m.weighted_by_people ? ', and busier, more populated spots count for more' : ''}. Actual results vary.</p></div>`;
 }
 function changeCard() {
  const H = d.history; if (H.length < 2) return '<div class="card"><b>First report</b><br><small>Changes will show here after the next scan.</small></div>';
  const a = H[H.length - 2], b = H[H.length - 1], dt = new Date(a.created).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
  const dAvg = a.avg != null && b.avg != null ? +(b.avg - a.avg).toFixed(1) : null, dTop = a.top3 != null && b.top3 != null ? b.top3 - a.top3 : null;
  const good = (dAvg != null && dAvg < 0) || (dTop != null && dTop > 0), bad = (dAvg != null && dAvg > 0) || (dTop != null && dTop < 0);
  const col = good && !bad ? '#2e9e57' : bad && !good ? '#d9503f' : '#5b6068';
  const word = good && !bad ? 'Improved' : bad && !good ? 'Slipped' : 'Little change';
  const part = (label, v, unit, lowerBetter) => v == null ? '' : `<div><small>${label}</small><b style="color:${v === 0 ? '#5b6068' : (v < 0) === lowerBetter ? '#2e9e57' : '#d9503f'}">${v > 0 ? '▲ +' : v < 0 ? '▼ ' : ''}${v}${unit}</b></div>`;
  return `<div class="card" style="border-left:6px solid ${col}"><b style="color:${col}">${word} since the last report (${dt})</b><div class="stats" style="margin-top:8px">${part('Average rank (lower is better)', dAvg, '', true)}${part('Top-3 coverage', dTop, ' pts', false)}${part('Spots where found', b.found - a.found, '', false)}</div><p style="margin:10px 0 0;font-size:14px;color:#3a3f46"><b>What changed:</b> ${esc(whyNote())}</p></div>`;
 }
 const head = `<header>${d.brand.logo ? `<img src="${esc(d.brand.logo)}" alt="">` : ''}<b>${esc(d.brand.name || 'Local ranking report')}</b></header>`;
 app.innerHTML = `${head}<h1>${esc(d.business.name)}</h1><p class="sub">${esc(d.business.address)}<br>“${esc(d.keyword)}” on ${esc(d.platform)} · scanned ${new Date(L.created).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}</p>
  ${demo ? '<div class="notice">Sample data: these rankings are illustrative, not real search results.</div>' : ''}
  ${reachCard()}
  ${aiGapCard()}
  ${napCard()}
  ${meterCard()}
  ${changeCard()}
  <div class="card"><div class="stats"><div><small>Average rank</small><b>${L.avg ?? '–'}</b></div><div><small>Top-3 coverage</small><b>${L.top3 == null ? '–' : L.top3 + '%'}</b></div><div><small>Spots where found</small><b>${L.found}/${L.total}</b></div></div></div>
  <div class="card">${map || '<p>No map points available.</p>'}</div>${trend}
  ${d.scans.length > 1 ? `<div class="card noprint" id="cmp"><b>Compare two dates</b><div class="cmpsel"><label>From <select id="ca">${d.scans.map((s, i) => `<option value="${i}"${i === 0 ? ' selected' : ''}>${new Date(s.created).toLocaleDateString()}</option>`).join('')}</select></label> <label>To <select id="cb">${d.scans.map((s, i) => `<option value="${i}"${i === d.scans.length - 1 ? ' selected' : ''}>${new Date(s.created).toLocaleDateString()}</option>`).join('')}</select></label></div><div id="cmpout"></div></div>` : ''}
  <p class="noprint" style="text-align:center"><button id="pr">Save as PDF / Print</button> <button id="csv">Download CSV</button></p>
  <footer>${d.brand.footer ? esc(d.brand.footer) + '<br>' : ''}Prepared by ${esc(d.brand.name || 'your agency')}</footer>`;

 document.getElementById('pr').addEventListener('click', () => window.print());
 document.getElementById('csv').addEventListener('click', () => {
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const lines = ['Date,Mode,Row,Column,Latitude,Longitude,Rank'];
  d.scans.forEach(s => s.points.forEach(p => lines.push([new Date(s.created).toISOString().slice(0, 10), s.mode === 'live' ? 'real' : 'sample', p.row, p.col, p.lat, p.lng, p.rank ?? 'not found'].map(q).join(','))));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
  a.download = (d.business.name + ' ' + d.keyword).replace(/[^\w]+/g, '-').toLowerCase() + '.csv'; a.click(); URL.revokeObjectURL(a.href);
 });
 const cmp = document.getElementById('cmp');
 if (cmp) {
  const stat = s => { const f = s.points.filter(p => p.rank); return { avg: f.length ? f.reduce((t, p) => t + p.rank, 0) / f.length : null, top3: s.points.length ? Math.round(100 * f.filter(p => p.rank <= 3).length / s.points.length) : 0 }; };
  const draw = () => {
   const A = d.scans[+document.getElementById('ca').value], B = d.scans[+document.getElementById('cb').value];
   const key = p => p.row != null ? p.row + ',' + p.col : p.lat + ',' + p.lng, am = new Map(A.points.map(p => [key(p), p.rank]));
   let up = 0, down = 0; B.points.forEach(p => { const o = am.get(key(p)); if (o == null && p.rank == null) return; const x = o ?? 99, y = p.rank ?? 99; if (y < x) up++; else if (y > x) down++; });
   const sa = stat(A), sb = stat(B), dAvg = sa.avg != null && sb.avg != null ? (sb.avg - sa.avg).toFixed(1) : null;
   const mini = s => { const n = s.size; return `<div style="display:grid;grid-template-columns:repeat(${n},1fr);gap:3px;max-width:240px">${[...s.points].sort((a, b) => (a.row - b.row) || (a.col - b.col)).map(p => `<div style="background:${color(p.rank)};color:#fff;border-radius:6px;text-align:center;font-size:11px;font-weight:700;padding:5px 0">${p.rank || '–'}</div>`).join('')}</div>`; };
   document.getElementById('cmpout').innerHTML = `<div class="stats" style="margin:10px 0"><div><small>Average rank</small><b>${sa.avg == null ? '–' : sa.avg.toFixed(1)} → ${sb.avg == null ? '–' : sb.avg.toFixed(1)}</b>${dAvg == null ? '' : `<small>${dAvg < 0 ? 'improved by ' + (-dAvg) : dAvg > 0 ? 'dropped by ' + dAvg : 'no change'}</small>`}</div><div><small>Top-3 coverage</small><b>${sa.top3}% → ${sb.top3}%</b></div><div><small>Spots improved / dropped</small><b>${up} / ${down}</b></div></div>
    <div style="display:flex;gap:18px;flex-wrap:wrap"><div><small>${new Date(A.created).toLocaleDateString()}</small>${mini(A)}</div><div><small>${new Date(B.created).toLocaleDateString()}</small>${mini(B)}</div></div>`;
  };
  cmp.addEventListener('change', draw); draw();
 }
})();

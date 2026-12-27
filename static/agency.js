// Agency tools: scheduled recurring scans, white-label branding and shareable client report links.
(() => {
 titles.agency = ['Agency', 'Run your clients on autopilot.', 'Schedule recurring scans, brand your reports with your own logo and send clients a live report link.'];
 const section = document.createElement('section');
 section.id = 'agency-view'; section.hidden = true;
 document.getElementById('billing-view').after(section);
 const css = document.createElement('style');
 css.textContent = `.ag-box{background:#fff;border:1.5px solid rgba(13,14,15,.1);border-radius:14px;padding:18px 20px;margin:0 0 16px;max-width:900px}
 .ag-box h3{margin:0 0 4px}.ag-box p.ag-sub{margin:0 0 12px;color:var(--muted);font-size:13.5px}
 .ag-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;align-items:end}
 .ag-form label{display:block;font-weight:600;font-size:12.5px}.ag-form select,.ag-form input[type=text]{width:100%;margin-top:4px;padding:8px 10px}
 .ag-tbl{width:100%;border-collapse:collapse;font-size:13px;margin-top:12px}.ag-tbl th,.ag-tbl td{text-align:left;padding:8px 9px;border-bottom:1px solid rgba(13,14,15,.1);vertical-align:top}
 .ag-tag{display:inline-block;font-size:11px;font-weight:700;border-radius:99px;padding:2px 9px;background:#e8f5e9;color:#1b6b2f}.ag-tag.off{background:#fff4e0;color:#b36b00}
 .ag-note{font-size:12.5px;color:var(--muted);margin:6px 0 0}.ag-err{color:#b3261e;font-size:13px;min-height:18px;margin:6px 0 0}
 .ag-brand{display:grid;grid-template-columns:1fr 1fr;gap:12px}.ag-brand label{display:block;font-weight:600;font-size:12.5px}.ag-brand input[type=text]{width:100%;margin-top:4px;padding:8px 10px}
 .ag-logo{height:44px;max-width:160px;object-fit:contain;border:1px dashed rgba(13,14,15,.2);border-radius:8px;padding:3px;background:#fff;margin-top:6px}
 .ag-btns{display:flex;gap:6px;flex-wrap:wrap}.ag-btns button,.ag-btns a{font-size:12px;padding:4px 9px}
 @media print{body>*:not(#ag-audit-wrap){display:none!important}#ag-audit-wrap{position:static!important;background:#fff!important;padding:0!important}.noprint{display:none!important}}@media(max-width:640px){.ag-brand{grid-template-columns:1fr}}`;
 document.head.append(css);
 let napRes = null, pros = null, rev = null, dens = null, gta = null, gtaIdx = 0, xr = null, revCfg = null, badgeAt = 0, alertsData = null, sched = null, reports = null, loading = false, logo = null, comp = null, compIdx = 0;
 const E = s => esc(String(s ?? ''));
 const day = s => s ? new Date(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—';

 function schedRows() {
  if (!sched.schedules.length) return '<p class="ag-note">No schedules yet. Add one above and it runs on its own.</p>';
  return `<table class="ag-tbl"><tr><th>Location and keyword</th><th>Grid</th><th>Repeats</th><th>Next run</th><th>Last run</th><th>Cost per run</th><th></th></tr>${sched.schedules.map(s => `<tr>
   <td><b>${E(s.business_name)}</b><br>${E(s.keyword)} <small>(${E(sched.platforms[s.platform] || s.platform)})</small></td>
   <td>${s.size} × ${s.size}</td><td>${E(s.frequency)}</td>
   <td>${s.active ? day(s.next_run) : '<span class="ag-tag off">Paused</span>'}</td>
   <td>${day(s.last_run)}<br><small>${E(s.paused_reason || s.last_status)}</small></td>
   <td>${s.units.toLocaleString()} credits</td>
   <td class="ag-btns"><button class="secondary" data-run="${s.id}">Run now</button><button class="secondary" data-${s.active ? 'pause' : 'resume'}="${s.id}">${s.active ? 'Pause' : 'Resume'}</button><button class="secondary" data-del="${s.id}">Delete</button></td></tr>`).join('')}</table>`;
 }


 const spark = v => { const p = v.map((x, i) => x == null ? null : [i, x]).filter(Boolean); if (p.length < 2) return ''; const w = 90, h = 24, n = v.length - 1 || 1; return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline fill="none" stroke="#ff6a3d" stroke-width="2" points="${p.map(([i, x]) => (i * w / n).toFixed(1) + ',' + (h - 2 - x / 100 * (h - 4)).toFixed(1)).join(' ')}"/></svg>`; };
 const arrow = d => d == null ? '<small>–</small>' : d > 0 ? `<b style="color:#1b6b2f">▲ ${d}</b>` : d < 0 ? `<b style="color:#b3261e">▼ ${-d}</b>` : '<small>no change</small>';
 function compHtml() {
  if (!comp) return reports.combos.length ? '<p class="ag-note">Loading…</p>' : '';
  if (comp.error) return `<p class="ag-err">${E(comp.error)}</p>`;
  if (!comp.competitors.length) return '<p class="ag-note">No competitors recorded for this series yet.</p>';
  const y = comp.you.latest;
  return `${comp.sample ? '<p class="ag-note">Includes sample data, so names and numbers are illustrative.</p>' : ''}<table class="ag-tbl"><tr><th>Business</th><th>Top-3 coverage now</th><th>Change vs last scan</th><th>Trend</th><th>Avg rank</th></tr>
   <tr><td><b>${E(comp.business)} (you)</b></td><td>${y && y.top3 != null ? y.top3 + '%' : '–'}</td><td>${arrow(comp.you.series.length > 1 ? comp.you.series.at(-1) - comp.you.series.at(-2) : null)}</td><td>${spark(comp.you.series)}</td><td>${y && y.avg != null ? y.avg : '–'}</td></tr>
   ${comp.competitors.map(c => `<tr><td>${E(c.name)}</td><td>${c.latest ? c.latest.top3 + '%' : '–'}</td><td>${arrow(c.top3_change)}</td><td>${spark(c.series)}</td><td>${c.latest && c.latest.avg != null ? c.latest.avg : '–'}</td></tr>`).join('')}</table>
   <p class="ag-note">Top-3 coverage is the share of grid spots where the business ranks in the top three. ${comp.dates.length} scan${comp.dates.length === 1 ? '' : 's'} in this series.</p>`;
 }
 async function loadComp() {
  const x = reports.combos[compIdx]; if (!x) return; comp = null;
  try { comp = await api(`agency/competitors?business_id=${encodeURIComponent(x.business_id)}&keyword=${encodeURIComponent(x.keyword)}&platform=${encodeURIComponent(x.platform)}`); } catch (e) { comp = { error: e.message }; }
  const el = document.getElementById('ag-comp'); if (el) el.innerHTML = compHtml();
 }


 const rc = r => !r ? '#c9ccd1' : r <= 3 ? '#2e9e57' : r <= 10 ? '#e0a81c' : '#d9503f';
 const cur = () => reports.combos[gtaIdx];
 const q = x => `business_id=${encodeURIComponent(x.business_id)}&keyword=${encodeURIComponent(x.keyword)}&platform=${encodeURIComponent(x.platform)}`;
 function xrayHtml() {
  if (!xr) return '<p class="ag-note">Click a spot on the grid to see why the top three rank above you there.</p>';
  if (xr.error) return `<p class="ag-err">${E(xr.error)}</p>`;
  const cell = (v, f) => v == null ? '<small>n/a</small>' : f ? f(v) : E(v);
  const rows = [xr.you, ...xr.leaders].map((r, i) => `<tr${i === 0 ? ' style="background:#fff8f0"' : ''}><td><b>${i === 0 ? 'You: ' : '#' + r.rank + ' '}${E(r.name)}</b></td><td>${cell(r.category)}</td><td>${cell(r.rating)}</td><td>${cell(r.reviews, v => v.toLocaleString())}</td><td>${cell(r.photos)}</td><td>${r.keyword_in_name == null ? '<small>n/a</small>' : r.keyword_in_name ? 'Yes' : 'No'}</td><td>${cell(r.site)}</td></tr>`).join('');
  return `<h4 style="margin:12px 0 4px">Spot ${xr.spot.row + 1},${xr.spot.col + 1}: you rank ${xr.spot.rank || 'nowhere in the results'}</h4>${xr.sample ? '<p class="ag-note">Sample scan: the details below are illustrative.</p>' : ''}
   <table class="ag-tbl"><tr><th>Listing</th><th>Main category</th><th>Rating</th><th>Reviews</th><th>Photos</th><th>Keyword in name</th><th>Website link goes to</th></tr>${rows}</table>
   <p style="margin:10px 0 4px"><b>Why #1 is ahead here</b></p><ul style="margin:0 0 0 18px;font-size:13.5px">${xr.gaps.map(g => `<li>${E(g)}</li>`).join('')}</ul>${xr.notes.map(n => `<p class="ag-note">${E(n)}</p>`).join('')}
   <p class="ag-note">Not measured yet: ${xr.unavailable.map(E).join('; ')}.</p>`;
 }

 const nf = n => Math.round(n).toLocaleString();
 function densHtml() {
  if (!dens) return '<p class="ag-note">Loading population data…</p>';
  if (dens.error) return `<p class="ag-note">${E(dens.error)}</p>`;
  const r = dens.reach, max = Math.max(...dens.spots.map(s => s.pop), 1);
  const cell = s => { const a = 0.12 + 0.88 * s.pop / max; return `<div title="${nf(s.pop)} people, about ${nf(s.homes)} homes" style="background:rgba(60,90,200,${a.toFixed(2)});color:${a > 0.5 ? '#fff' : '#223'};border-radius:6px;font-size:11px;text-align:center;padding:5px 0;outline:3px solid ${rc(s.rank)};outline-offset:-3px">${s.pop >= 1000 ? (s.pop / 1000).toFixed(1) + 'k' : nf(s.pop)}</div>`; };
  const sorted = [...dens.spots].sort((a, b) => (a.row - b.row) || (a.col - b.col));
  const sug = dens.suggestion && !dens.suggestion.error ? dens.suggestion : null;
  const tr = dens.trend.length > 1 ? `<p class="ag-note">Homes reached over time: ${dens.trend.map(t => `${new Date(t.created).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${nf(t.homes_top3)} (${t.pct_top3}%)`).join(' → ')}</p>` : '';
  return `<p style="font-size:15px;margin:8px 0">You are in the <b>top 3</b> for about <b>${nf(r.homes_top3)} of ${nf(r.homes)} homes</b> (${nf(r.people_top3)} of ${nf(r.people)} people), <b>${r.pct_top3 ?? 0}%</b> of the people in this grid.${dens.sample ? ' <small>(Sample ranks on real population.)</small>' : ''}</p>${tr}
   <div style="display:grid;grid-template-columns:repeat(${dens.size},minmax(34px,48px));gap:3px;margin:8px 0">${sorted.map(cell).join('')}</div>
   <p class="ag-note">Blue = people in each grid cell (darker is denser). The outline shows your rank there: green top 3, amber 4–10, red lower, grey not found.</p>
   ${dens.untapped.length ? `<p style="margin:8px 0 2px"><b>Biggest populations you are not winning yet</b></p><ul style="margin:0 0 0 18px;font-size:13.5px">${dens.untapped.map(s => `<li>Spot ${s.row + 1},${s.col + 1}: about ${nf(s.homes)} homes, you rank ${s.rank || 'nowhere'}</li>`).join('')}</ul>` : '<p class="ag-note">You are in the top 3 in all of the most populated spots.</p>'}
   ${sug ? (sug.gain_pct > 5 ? `<p style="margin:10px 0 2px"><b>Better scan area:</b> centering the grid at ${sug.lat}, ${sug.lng} (${sug.km_moved} km away) would cover about ${nf(sug.people)} people, ${sug.gain_pct}% more than now. <button class="secondary" data-usecenter="${sug.lat},${sug.lng}">Use as scan center</button></p>` : '<p class="ag-note">Your grid already covers about as many people as any nearby area of the same size.</p>') : ''}
   <p class="ag-note">${E(dens.source)} Costs no credits.</p>`;
 }

 function revVelHtml() {
  if (!rev) return '<p class="ag-note">Loading…</p>';
  if (rev.error) return `<p class="ag-err">${E(rev.error)}</p>`;
  if (!rev.listings.length) return `<p class="ag-note">Needs at least two scans that recorded review counts. Google Maps scans run from 27 Dec onward do; older scans, Apple Maps and AI scans do not.${rev.sample ? ' Sample scans never include review counts.' : ''}</p>`;
  return `<table class="ag-tbl"><tr><th>Listing</th><th>Reviews</th><th>Gained</th><th>Per 30 days</th><th>Over</th><th></th></tr>${rev.listings.map(l => `<tr${l.you ? ' style="background:#fff8f0"' : ''}><td><b>${l.you ? 'You: ' : ''}${E(l.name)}</b></td><td>${l.first} → ${l.last}</td><td>${l.gain > 0 ? '+' : ''}${l.gain}</td><td>${l.per_30_days}</td><td>${l.days} days</td><td>${l.flag ? `<span class="ag-tag off" title="${E(l.flag)}">Check</span> <small>${E(l.flag)}</small>` : ''}</td></tr>`).join('')}</table><p class="ag-note">Based on review counts at each scan, so more frequent scans give a sharper picture. Which words appear in reviews is not tracked yet. Costs no credits.</p>`;
 }

 function prosHtml() {
  if (!pros) return '';
  if (pros.error) return `<p class="ag-err">${E(pros.error)}</p>`;
  if (!pros.prospects.length) return `<p class="ag-note">Searched ${pros.searched} listings and none looked weak enough to pitch. Try another trade or location.</p>`;
  return `<p class="ag-note">${E(pros.note)} Searched ${pros.searched} “${E(pros.niche)}” listings around ${E(pros.around)}.${pros.credits_charged ? ` ${pros.credits_charged} credits used.` : ' No credits used.'}</p>
   <table class="ag-tbl"><tr><th>Business</th><th>Rank</th><th>Rating</th><th>Reviews</th><th>Website</th><th>Claimed</th><th>Pitch points</th><th></th></tr>${pros.prospects.map((x, i) => `<tr><td><b>${E(x.name)}</b><br><small>${E(x.address || '')}</small></td><td>${x.rank ?? '–'}</td><td>${x.rating ?? '–'}</td><td>${x.reviews ?? '–'}</td><td>${x.website ? 'Yes' : 'No'}</td><td>${x.claimed === false ? 'No' : x.claimed ? 'Yes' : '–'}</td><td><small>${x.why.map(E).join(' ')}</small></td><td class="ag-btns"><button class="secondary" data-audit="${i}">Audit</button></td></tr>`).join('')}</table>
   <p><button class="secondary" id="ag-pros-csv">Download CSV</button></p>`;
 }
 function auditHtml(x) {
  const b = reports.brand, nm = b.name || 'Your agency';
  return `<div id="ag-audit-wrap" style="position:fixed;inset:0;background:rgba(13,14,15,.55);z-index:50;overflow:auto;padding:24px"><div style="background:#fff;max-width:720px;margin:0 auto;border-radius:14px;padding:28px 32px;border-top:8px solid ${E(b.color || '#ff6a3d')}">
   <div style="display:flex;align-items:center;gap:12px;margin-bottom:14px">${b.logo ? `<img src="${E(b.logo)}" alt="" style="max-height:44px;max-width:150px">` : ''}<b style="font-size:18px">${E(nm)}</b></div>
   <h2 style="margin:0 0 2px">Local visibility audit: ${E(x.name)}</h2><p style="margin:0 0 14px;color:#5b6068">${E(x.address || '')} · “${E(pros.niche)}” search around ${E(pros.around)} · ${new Date().toLocaleDateString()}</p>
   ${pros.sample ? '<p style="background:#fff4e0;padding:8px 12px;border-radius:8px;font-size:13px">Sample data: for illustration only.</p>' : ''}
   <table class="ag-tbl"><tr><th>Google rank</th><th>Rating</th><th>Reviews</th><th>Main category</th><th>Website linked</th><th>Profile claimed</th></tr><tr><td>#${x.rank ?? '–'}</td><td>${x.rating ?? '–'}</td><td>${x.reviews ?? '–'}</td><td>${E(x.category || '–')}</td><td>${x.website ? 'Yes' : 'No'}</td><td>${x.claimed === false ? 'No' : x.claimed ? 'Yes' : 'Unknown'}</td></tr></table>
   <h3 style="margin:16px 0 4px">What we found</h3><ul style="margin:0 0 0 18px">${x.why.map(w => `<li>${E(w)}</li>`).join('')}</ul>
   <div id="ag-audit-nap" class="noprint"></div><h3 style="margin:16px 0 4px">What we would do first</h3><ol style="margin:0 0 0 18px"><li>Claim and complete the Google Business Profile: categories, services, hours, photos.</li><li>Build a page for each area and service, linked from the profile.</li><li>Start a steady review routine and reply to every review.</li></ol>
   <p style="margin-top:18px;color:#5b6068;font-size:13px">${E(b.footer || '')}</p>
   <p class="noprint" style="text-align:right"><button class="secondary" id="ag-audit-nap-btn" data-i="${pros.prospects.indexOf(x)}">Add website consistency check</button> <button class="primary" id="ag-audit-print">Print / Save as PDF</button> <button class="secondary" id="ag-audit-close">Close</button></p></div></div>`;
 }

 function napHtml() {
  if (!napRes) return '';
  if (napRes.error) return `<p class="ag-err">${E(napRes.error)}</p>`;
  const icon = { match: '✅', mismatch: '⚠️', not_found: '❔', cannot_compare: '➖' }, col = { match: '#1b6b2f', mismatch: '#b3261e', not_found: '#8a5200', cannot_compare: '#5b6068' };
  return `<p style="margin:8px 0"><b>${napRes.mismatches ? napRes.mismatches + ' mismatch' + (napRes.mismatches === 1 ? '' : 'es') + ' found' : 'No mismatches found'}</b> for ${E(napRes.business)} on ${E(napRes.website)}. Pages read: ${napRes.pages.map(p => E(p.kind)).join(', ')}.</p>
   <table class="ag-tbl"><tr><th></th><th>Check</th><th>Result</th></tr>${napRes.checks.map(k => `<tr><td>${icon[k.status]}</td><td><b>${E(k.item)}</b></td><td style="color:${col[k.status]}">${E(k.message)}${k.site && k.site.length ? `<br><small>On the site: ${k.site.map(E).join(', ')}</small>` : ''}</td></tr>`).join('')}</table><p class="ag-note">${E(napRes.note)}</p>`;
 }
 function planHtml() {
  if (!gta) return '<p class="ag-note">Loading…</p>';
  if (gta.error) return `<p class="ag-err">${E(gta.error)}</p>`;
  if (!gta.plan.length) return '<p class="ag-note">No weak spots on the outer ring. Nice work: nothing to expand into right now.</p>';
  return `<p class="ag-note">${E(gta.note)}${gta.sample ? ' (Sample scan.)' : ''}</p>${gta.plan.map(g => `<div style="border:1px solid rgba(13,14,15,.12);border-radius:10px;padding:10px 12px;margin:8px 0"><b>${E(g.area)}</b> <span class="ag-tag ${g.priority === 'High' ? 'off' : ''}">${g.priority} priority</span> <small>${g.spots} weak spot${g.spots === 1 ? '' : 's'}${g.not_found ? ', not found in ' + g.not_found : g.worst ? ', worst rank ' + g.worst : ''}${g.homes ? ' · about ' + nf(g.homes) + ' homes' : ''}</small>
   <ul style="margin:6px 0 0 18px;font-size:13.5px">${g.tasks.map(t => `<li>${E(t)}</li>`).join('')}</ul></div>`).join('')}<p><button class="secondary" id="ag-plan-copy">Copy checklist</button></p>`;
 }
 function revHtml() {
  const c = revCfg || {};
  return `<form id="ag-revform" class="ag-form" style="margin-top:6px"><label>Average job value ($)<input id="ag-rv-job" type="text" inputmode="decimal" value="${E(c.job_value ?? '')}" placeholder="12000"></label>
   <label>Close rate (%)<input id="ag-rv-close" type="text" inputmode="decimal" value="${E(c.close_rate ?? '')}" placeholder="30"></label>
   <label>Quote requests a month if visible everywhere<input id="ag-rv-leads" type="text" inputmode="decimal" value="${E(c.monthly_leads ?? '')}" placeholder="20"></label>
   <button class="primary" type="submit">${revCfg ? 'Update meter' : 'Show on client report'}</button>${revCfg ? '<button class="secondary" type="button" id="ag-rv-off">Hide from report</button>' : ''}</form><p class="ag-err" id="ag-rverr"></p>
   <p class="ag-note">An estimate, not a promise. Spots in the top 3 count as won, ranks 4 to 10 as half won, the rest as missed. Your own numbers go in, so the dollars are only as good as your guesses.</p>`;
 }
 function gtaHtml() {
  const x = cur(); if (!x) return '<p class="ag-note">Run a scan first.</p>';
  const g = gta && gta.grid ? `<div style="display:grid;grid-template-columns:repeat(${gta.grid.size},44px);gap:4px;margin:8px 0">${[...gta.grid.points].sort((a, b) => (a.row - b.row) || (a.col - b.col)).map(p => `<button data-spot="${p.row},${p.col}" title="Why am I here?" style="background:${rc(p.rank)};color:#fff;border:0;border-radius:8px;height:40px;font-weight:700;cursor:pointer">${p.rank || '–'}</button>`).join('')}</div>` : '';
  return `${g}<div id="ag-xray">${xrayHtml()}</div>
   <h4 style="margin:16px 0 2px">Reach and density</h4><div id="ag-dens">${densHtml()}</div>
   <h4 style="margin:16px 0 2px">Review velocity</h4><div id="ag-revvel">${revVelHtml()}</div>
   <h4 style="margin:16px 0 2px">Radius-expansion plan</h4><div id="ag-plan">${planHtml()}</div>
   <h4 style="margin:16px 0 2px">Revenue-lost meter</h4><div id="ag-rev">${revHtml()}</div>`;
 }
 async function loadGta() {
  const x = cur(); if (!x) return; gta = null; xr = null; dens = null;
  rev = null; api('agency/reviews?' + q(x)).then(r => { rev = r; }, e => { rev = { error: e.message }; }).then(() => { const el = document.getElementById('ag-revvel'); if (el) el.innerHTML = revVelHtml(); });
  api('agency/density?' + q(x)).then(r => { dens = r; }, e => { dens = { error: e.message }; }).then(() => { const el = document.getElementById('ag-dens'); if (el) el.innerHTML = densHtml(); });
  try { [gta, revCfg] = await Promise.all([api('agency/radius-plan?' + q(x)), api('agency/revenue?business_id=' + encodeURIComponent(x.business_id)).then(r => r.config)]); } catch (e) { gta = { error: e.message }; }
  const el = document.getElementById('ag-gta'); if (el) el.innerHTML = gtaHtml();
 }
 function alertHtml() {
  if (!alertsData) return '';
  const rows = alertsData.alerts, muted = alertsData.muted || [];
  const mutedList = muted.length ? `<details style="margin-top:10px"><summary class="ag-note">Muted alerts (${muted.length})</summary><table class="ag-tbl">${muted.map(m => `<tr><td>${E(m.business_name)}</td><td>${m.competitor ? E(m.competitor) : '<i>all competitors</i>'}</td><td class="ag-btns"><button class="secondary" data-unmute="${E(m.business_id)}" data-comp="${E(m.competitor ?? '')}" data-all="${m.competitor ? '' : '1'}">Unmute</button></td></tr>`).join('')}</table></details>` : '';
  const napBox = (alertsData.nap_alerts || []).length ? `<div class="ag-box" style="border-color:#f0b4a8"><h3>Profile consistency alerts <span class="ag-tag">Free</span></h3><p class="ag-sub">New mismatches between a Google profile and its website, found by the automatic check after the latest scan.</p><ul style="margin:0 0 0 18px;font-size:13.5px">${alertsData.nap_alerts.map(n => `<li><b>${E(n.business_name)}</b>: new mismatch in ${n.items.map(E).join(', ')} <small>(${day(n.checked)}, ${E(n.website || '')})</small></li>`).join('')}</ul></div>` : '';
  if (!rows.length) return napBox + `<div class="ag-box"><h3>Competitor alerts</h3><p class="ag-note">No rival has overtaken a client since the last scans. You will see it here when one does.</p>${mutedList}</div>`;
  return napBox + `<div class="ag-box" style="border-color:#f0b4a8"><h3>Competitor alerts <span class="ag-tag">Free</span> <span class="ag-tag off">${rows.length}</span></h3><p class="ag-sub">Rivals that now rank above your client in spots where your client was ahead at the previous scan.</p>
   <table class="ag-tbl"><tr><th>Client and keyword</th><th>Competitor</th><th>Spots lost</th><th>Latest scan</th><th></th></tr>${rows.map(x => `<tr><td><b>${E(x.business_name)}</b><br>${E(x.keyword)}</td><td>${E(x.competitor)}</td><td><b style="color:#b3261e">${x.spots}</b></td><td>${day(x.on)}${x.sample ? ' <small>(sample)</small>' : ''}</td>
   <td class="ag-btns"><button class="secondary" data-mute="${E(x.business_id)}" data-comp="${E(x.competitor)}">Mute competitor</button><button class="secondary" data-mute="${E(x.business_id)}" data-all="1">Mute client</button></td></tr>`).join('')}</table>
   <p class="ag-note">Email alerts will follow once email sending is set up.</p>${mutedList}</div>`;
 }
 function draw() {
  if (!sched || !reports) { section.innerHTML = '<div class="ag-box">Loading…</div>'; return; }
  const biz = (state.businesses || []);
  const b = reports.brand;
  const origin = location.origin;
  section.innerHTML = `${alertHtml()}
  <div class="ag-box"><h3>Scheduled scans</h3><p class="ag-sub">Pick a location and keyword once. Gridlocal re-scans it every day, week or month, so the trend line builds itself. Each run uses credits like a normal scan; a schedule pauses itself if credits run out.</p>
   <form id="ag-sform" class="ag-form">
    <label>Location<select id="ag-biz">${biz.map(x => `<option value="${E(x.id)}">${E(x.name)}</option>`).join('') || '<option value="">Add a location first</option>'}</select></label>
    <label>Keyword<input id="ag-kw" type="text" maxlength="120" placeholder="e.g. emergency plumber" required></label>
    <label>Platform<select id="ag-plat">${Object.entries(sched.platforms).map(([k, n]) => `<option value="${k}">${E(n)}</option>`).join('')}</select></label>
    <label>Grid<select id="ag-size">${sched.sizes.map(n => `<option value="${n}"${n === 5 ? ' selected' : ''}>${n} × ${n}</option>`).join('')}</select></label>
    <label>Repeat<select id="ag-freq">${sched.frequencies.map(f => `<option value="${f}"${f === 'weekly' ? ' selected' : ''}>${f[0].toUpperCase() + f.slice(1)}</option>`).join('')}</select></label>
    <button class="primary" type="submit">Add schedule</button></form>
   <p class="ag-err" id="ag-err"></p>
   ${schedRows()}
   <p class="ag-note">Up to ${sched.max} schedules. Scheduled scans run once a day around 6 AM UTC. Emailing reports on a schedule is coming soon.</p></div>
  <div class="ag-box"><h3>Your branding</h3><p class="ag-sub">Shown on the client report pages you share. Clients never see Gridlocal prices, credits or other customers.</p>
   <form id="ag-bform"><div class="ag-brand">
    <label>Agency name<input id="ag-bname" type="text" maxlength="60" value="${E(b.name)}" placeholder="Your agency name" required></label>
    <label>Brand color<input id="ag-bcolor" type="color" value="${E(b.color)}"></label>
    <label>Logo (PNG, JPG or WebP, under 100 KB)<input id="ag-blogo" type="file" accept="image/png,image/jpeg,image/webp">${b.logo ? `<img class="ag-logo" id="ag-logo-prev" alt="Logo" src="${E(b.logo)}">` : '<img class="ag-logo" id="ag-logo-prev" alt="" hidden>'}</label>
    <label>Footer text<input id="ag-bfoot" type="text" maxlength="200" value="${E(b.footer)}" placeholder="e.g. Questions? Call 555-0100"></label></div>
    <p><button class="primary" type="submit">Save branding</button> <button class="secondary" type="button" id="ag-logo-clear">Remove logo</button></p><p class="ag-err" id="ag-berr"></p></form></div>
  <div class="ag-box"><h3>Client report links</h3><p class="ag-sub">A private link anyone can open without signing in. It always shows your latest scan for that keyword, with a trend, and can be saved as a PDF. Revoke it any time.</p>
   <form id="ag-rform" class="ag-form"><label>Report<select id="ag-rcombo">${reports.combos.map((x, i) => `<option value="${i}">${E(x.business_name)} · ${E(x.keyword)} · ${E(sched.platforms[x.platform] || x.platform)}</option>`).join('') || '<option value="">Run a scan first</option>'}</select></label>
    <button class="primary" type="submit">Create link</button></form><p class="ag-err" id="ag-rerr"></p>
   ${reports.reports.length ? `<table class="ag-tbl"><tr><th>Report</th><th>Created</th><th></th></tr>${reports.reports.map(r => `<tr><td><b>${E(r.business_name)}</b><br>${E(r.keyword)} <small>(${E(sched.platforms[r.platform] || r.platform)})</small></td><td>${day(r.created)}</td>
    <td class="ag-btns"><button class="secondary" data-copy="${E(r.token)}">Copy link</button><a class="secondary" href="${origin}/report/${E(r.token)}" target="_blank" rel="noopener">Open</a><button class="secondary" data-revoke="${E(r.token)}">Revoke</button></td></tr>`).join('')}</table>` : '<p class="ag-note">No links yet.</p>'}</div>
  <div class="ag-box"><h3>Competitor tracking <span class="ag-tag">Free, no credits</span></h3><p class="ag-sub">Who shows up around you, and whether they are gaining or losing ground between scans. Built from scans you already ran, so it costs no credits.</p>
   <label style="font-weight:600;font-size:12.5px">Scan series<select id="ag-ccombo" style="margin-left:6px;padding:6px 8px">${reports.combos.map((x, i) => `<option value="${i}"${i === compIdx ? ' selected' : ''}>${E(x.business_name)} · ${E(x.keyword)} · ${E(sched.platforms[x.platform] || x.platform)}</option>`).join('') || '<option value="">Run a scan first</option>'}</select></label>
   <div id="ag-comp">${compHtml()}</div></div>
  <div class="ag-box"><h3>Prospecting map</h3><p class="ag-sub">Find businesses that rank poorly or look neglected, with pitch points for each. One search uses 2 credits (the same as one grid spot) and looks at the top 100 Google Maps results around a saved location; details are returned for the top 40.</p>
   <form id="ag-pform" class="ag-form"><label>Search around<select id="ag-ploc">${biz.map(x => `<option value="${E(x.id)}">${E(x.name)}</option>`).join('')}</select></label><label>Niche<input id="ag-pniche" type="text" maxlength="80" placeholder="e.g. roofing contractor" required></label><button class="primary" type="submit">Find prospects (2 credits)</button></form>
   <p class="ag-err" id="ag-perr"></p><div id="ag-pros">${prosHtml()}</div></div>
  <div class="ag-box"><h3>NAP consistency check <span class="ag-tag">Free, no credits</span></h3><p class="ag-sub">Mismatched name, address or phone between a Google profile and its website quietly hurts rankings. This reads the website's home and contact pages and compares them with the Google profile details saved from your scans.</p>
   <form id="ag-nform" class="ag-form"><label>Location<select id="ag-nloc">${biz.map(x => `<option value="${E(x.id)}">${E(x.name)}</option>`).join('')}</select></label><label>Website (optional if known)<input id="ag-nsite" type="text" placeholder="https://example.com"></label>
   <label>Google phone (optional)<input id="ag-nphone" type="text" placeholder="(416) 555-0100"></label><label style="font-weight:500"><input type="checkbox" id="ag-nshare" checked> Show on client report</label><button class="primary" type="submit">Check consistency</button></form><p class="ag-err" id="ag-nerr"></p><div id="ag-nap">${napHtml()}</div></div>
  <div class="ag-box"><h3>Grid-to-Action <span class="ag-tag">Free, no credits</span></h3><p class="ag-sub">Turn the red and yellow spots into things to fix. Pick a scan series, click any spot to see why the leaders beat you there, then work through the area plan.</p>
   <label style="font-weight:600;font-size:12.5px">Scan series<select id="ag-gcombo" style="margin-left:6px;padding:6px 8px">${reports.combos.map((x, i) => `<option value="${i}"${i === gtaIdx ? ' selected' : ''}>${E(x.business_name)} · ${E(x.keyword)} · ${E(sched.platforms[x.platform] || x.platform)}</option>`).join('') || '<option value="">Run a scan first</option>'}</select></label>
   <div id="ag-gta">${gtaHtml()}</div></div>`;
  if (!gta && reports.combos.length) loadGta();
  if (!comp && reports.combos.length) loadComp();
 }

 async function load() {
  if (loading) return; loading = true;
  try { [sched, reports, alertsData] = await Promise.all([api('agency/schedules'), api('agency/reports'), api('agency/alerts')]); }
  catch (x) { section.innerHTML = `<div class="ag-box">${E(x.message)}</div>`; loading = false; return; }
  loading = false; draw();
 }
 async function reload() { try { [sched, reports, alertsData] = await Promise.all([api('agency/schedules'), api('agency/reports'), api('agency/alerts')]); draw(); } catch (x) { toast(x.message); } }

 section.addEventListener('submit', async e => {
  e.preventDefault();
  const id = e.target.id;
  try {
   if (id === 'ag-sform') {
    await api('agency/schedules', { business_id: document.getElementById('ag-biz').value, keyword: document.getElementById('ag-kw').value, platform: document.getElementById('ag-plat').value, size: +document.getElementById('ag-size').value, frequency: document.getElementById('ag-freq').value });
    toast('Schedule added. Its first run happens at the next daily run, or use Run now.'); await reload();
   } else if (id === 'ag-bform') {
    const payload = { name: document.getElementById('ag-bname').value, color: document.getElementById('ag-bcolor').value, footer: document.getElementById('ag-bfoot').value, logo: logo === null ? (reports.brand.logo || '') : logo };
    await api('agency/brand', payload); logo = null; toast('Branding saved.'); await reload();
   } else if (id === 'ag-nform') {
    const btn = e.target.querySelector('button'); btn.disabled = true; btn.textContent = 'Checking…'; document.getElementById('ag-nerr').textContent = '';
    try { napRes = await api('agency/nap', { business_id: document.getElementById('ag-nloc').value, website: document.getElementById('ag-nsite').value, phone: document.getElementById('ag-nphone').value, share: document.getElementById('ag-nshare').checked }); document.getElementById('ag-nap').innerHTML = napHtml(); }
    finally { btn.disabled = false; btn.textContent = 'Check consistency'; }
    return;
   } else if (id === 'ag-pform') {
    const btn = e.target.querySelector('button'); btn.disabled = true; btn.textContent = 'Searching…'; document.getElementById('ag-perr').textContent = '';
    try { pros = await api('agency/prospects', { business_id: document.getElementById('ag-ploc').value, niche: document.getElementById('ag-pniche').value }); document.getElementById('ag-pros').innerHTML = prosHtml(); }
    finally { btn.disabled = false; btn.textContent = 'Find prospects (2 credits)'; }
    if (pros && pros.credits_charged && typeof refresh === 'function') refresh();
    return;
   } else if (id === 'ag-revform') {
    const x = cur(); await api('agency/revenue', { business_id: x.business_id, job_value: document.getElementById('ag-rv-job').value.replace(/[$,\s]/g, ''), close_rate: document.getElementById('ag-rv-close').value, monthly_leads: document.getElementById('ag-rv-leads').value });
    revCfg = (await api('agency/revenue?business_id=' + encodeURIComponent(x.business_id))).config; document.getElementById('ag-rev').innerHTML = revHtml(); toast('Saved. The meter now shows on this client\'s report.'); return;
   } else if (id === 'ag-rform') {
    const x = reports.combos[+document.getElementById('ag-rcombo').value];
    if (!x) throw Error('Run a scan first.');
    const r = await api('agency/reports', { business_id: x.business_id, keyword: x.keyword, platform: x.platform });
    try { await navigator.clipboard.writeText(location.origin + '/report/' + r.token); toast('Link created and copied.'); } catch (_) { toast('Link created.'); }
    await reload();
   }
  } catch (x) { const el = document.getElementById(id === 'ag-nform' ? 'ag-nerr' : id === 'ag-pform' ? 'ag-perr' : id === 'ag-sform' ? 'ag-err' : id === 'ag-bform' ? 'ag-berr' : id === 'ag-revform' ? 'ag-rverr' : 'ag-rerr'); if (el) el.textContent = x.message; }
 });
 section.addEventListener('change', e => {
  if (e.target.id === 'ag-gcombo') { gtaIdx = +e.target.value; gta = xr = null; document.getElementById('ag-gta').innerHTML = gtaHtml(); loadGta(); return; }
  if (e.target.id === 'ag-ccombo') { compIdx = +e.target.value; comp = null; document.getElementById('ag-comp').innerHTML = compHtml(); loadComp(); return; }
  if (e.target.id !== 'ag-blogo') return;
  const f = e.target.files[0]; if (!f) return;
  const err = document.getElementById('ag-berr');
  if (f.size > 100000) { err.textContent = 'That logo is over 100 KB. Use a smaller image.'; e.target.value = ''; return; }
  const r = new FileReader();
  r.onload = () => { logo = r.result; const p = document.getElementById('ag-logo-prev'); p.src = logo; p.hidden = false; err.textContent = ''; };
  r.readAsDataURL(f);
 });
 section.addEventListener('click', async e => {
  const t = e.target;
  if (t.id === 'ag-logo-clear') { logo = ''; const p = document.getElementById('ag-logo-prev'); p.hidden = true; return; }
  const au = t.closest('[data-audit]');
  if (au) { document.body.insertAdjacentHTML('beforeend', auditHtml(pros.prospects[+au.dataset.audit])); return; }
  if (t.id === 'ag-audit-nap-btn') {
   const x = pros.prospects[+t.dataset.i]; t.disabled = true; t.textContent = 'Checking…'; const box = document.getElementById('ag-audit-nap');
   try { const r = await api('agency/prospect-nap', { website: x.website, name: x.name, address: x.address, phone: x.phone });
    box.classList.remove('noprint'); box.innerHTML = `<h3 style="margin:16px 0 4px">Website consistency</h3><ul style="margin:0 0 0 18px">${r.checks.map(k => `<li>${k.status === 'match' ? '✅' : k.status === 'mismatch' ? '⚠️' : '❔'} <b>${E(k.item)}</b>: ${E(k.message)}</li>`).join('')}</ul>`; t.remove(); }
   catch (er) { box.innerHTML = `<p class="ag-err">${E(er.message)}</p>`; t.disabled = false; t.textContent = 'Add website consistency check'; }
   return; }
  if (t.id === 'ag-audit-close') { document.getElementById('ag-audit-wrap').remove(); return; }
  if (t.id === 'ag-audit-print') { window.print(); return; }
  if (t.id === 'ag-pros-csv') { const qv = v => '"' + String(v ?? '').replace(/"/g, '""') + '"'; const lines = ['Business,Address,Rank,Rating,Reviews,Category,Website,Claimed,Pitch points'].concat(pros.prospects.map(x => [x.name, x.address, x.rank, x.rating, x.reviews, x.category, x.website ? 'yes' : 'no', x.claimed === false ? 'no' : x.claimed ? 'yes' : '', x.why.join(' ')].map(qv).join(','))); const el = document.createElement('a'); el.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })); el.download = 'prospects-' + pros.niche.replace(/[^\w]+/g, '-').toLowerCase() + '.csv'; el.click(); URL.revokeObjectURL(el.href); return; }
  const uc = t.closest('[data-usecenter]');
  if (uc) { const [la, ln] = uc.dataset.usecenter.split(','); const a1 = document.getElementById('center-lat'), a2 = document.getElementById('center-lng'); if (a1 && a2) { a1.value = la; a2.value = ln; a1.dispatchEvent(new Event('input', { bubbles: true })); a2.dispatchEvent(new Event('input', { bubbles: true })); view('overview'); toast('Scan center set. Run your next scan from the Map explorer.'); } else { try { await navigator.clipboard.writeText(la + ', ' + ln); } catch (_) {} toast('Coordinates copied: ' + la + ', ' + ln); } return; }
  const spot = t.closest('[data-spot]');
  if (spot) { const [r, cc] = spot.dataset.spot.split(','); xr = null; document.getElementById('ag-xray').innerHTML = '<p class="ag-note">Loading…</p>'; try { xr = await api(`agency/xray?${q(cur())}&row=${r}&col=${cc}`); } catch (er) { xr = { error: er.message }; } document.getElementById('ag-xray').innerHTML = xrayHtml(); return; }
  if (t.id === 'ag-plan-copy') { const text = gta.plan.map(g => `${g.area} (${g.priority} priority)\n` + g.tasks.map(k => '  [ ] ' + k).join('\n')).join('\n\n'); try { await navigator.clipboard.writeText(text); toast('Checklist copied.'); } catch (_) { prompt('Copy this checklist:', text); } return; }
  if (t.id === 'ag-rv-off') { try { await api('agency/revenue', { business_id: cur().business_id, show: false }); revCfg = null; document.getElementById('ag-rev').innerHTML = revHtml(); toast('Meter hidden from the report.'); } catch (er) { toast(er.message); } return; }
  const mu = t.closest('[data-mute]'), un = t.closest('[data-unmute]');
  if (mu || un) { const el = mu || un; try { await api(mu ? 'agency/alerts/mute' : 'agency/alerts/unmute', { business_id: el.dataset.mute || el.dataset.unmute, competitor: el.dataset.all ? null : el.dataset.comp }); await reload(); } catch (x) { toast(x.message); } return; }
  const run = t.closest('[data-run]'), pause = t.closest('[data-pause]'), resume = t.closest('[data-resume]'), del = t.closest('[data-del]'), cp = t.closest('[data-copy]'), rev = t.closest('[data-revoke]');
  try {
   if (run) { run.disabled = true; run.textContent = 'Running…'; const r = await api('agency/schedules/run', { id: run.dataset.run }); toast(r.message); await reload(); await (typeof refresh === 'function' ? refresh() : 0); }
   else if (pause) { await api('agency/schedules/update', { id: pause.dataset.pause, action: 'pause' }); await reload(); }
   else if (resume) { await api('agency/schedules/update', { id: resume.dataset.resume, action: 'resume' }); await reload(); }
   else if (del) { if (!confirm('Delete this schedule? Past scans stay in your history.')) return; await api('agency/schedules/update', { id: del.dataset.del, action: 'delete' }); await reload(); }
   else if (cp) { const u = location.origin + '/report/' + cp.dataset.copy; try { await navigator.clipboard.writeText(u); toast('Link copied.'); } catch (_) { prompt('Copy this link:', u); } }
   else if (rev) { if (!confirm('Revoke this link? Anyone who has it will see an error.')) return; await api('agency/reports/revoke', { token: rev.dataset.revoke }); await reload(); }
  } catch (x) { toast(x.message); await reload(); }
 });
 setInterval(() => {
  const nav = document.querySelector('nav[aria-label="Workspace"]');
  const ok = state?.account && (state.account.admin || state.account.plan === 'agency');
  const have = document.getElementById('nav-agency');
  if (nav && ok && !have) { const btn = document.createElement('button'); btn.id = 'nav-agency'; btn.dataset.view = 'agency'; btn.innerHTML = '<b class="ico">◫</b><span>Agency</span>'; nav.append(btn); }
  if (have && !ok) have.remove();
  if (nav && ok && Date.now() - badgeAt > 120000) { badgeAt = Date.now(); api('agency/alerts').then(r => { const n = document.getElementById('nav-agency'); if (n) n.querySelector('span').textContent = r.alerts.length ? `Agency (${r.alerts.length})` : 'Agency'; }).catch(() => {}); }
 }, 1000);
 new MutationObserver(() => { if (!section.hidden) { sched = reports = comp = alertsData = gta = xr = revCfg = dens = rev = pros = napRes = null; draw(); load(); } }).observe(section, { attributes: true, attributeFilter: ['hidden'] });
})();

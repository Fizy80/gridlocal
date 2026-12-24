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
 @media(max-width:640px){.ag-brand{grid-template-columns:1fr}}`;
 document.head.append(css);
 let badgeAt = 0, alertsData = null, sched = null, reports = null, loading = false, logo = null, comp = null, compIdx = 0;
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

 function alertHtml() {
  if (!alertsData) return '';
  const rows = alertsData.alerts, muted = alertsData.muted || [];
  const mutedList = muted.length ? `<details style="margin-top:10px"><summary class="ag-note">Muted alerts (${muted.length})</summary><table class="ag-tbl">${muted.map(m => `<tr><td>${E(m.business_name)}</td><td>${m.competitor ? E(m.competitor) : '<i>all competitors</i>'}</td><td class="ag-btns"><button class="secondary" data-unmute="${E(m.business_id)}" data-comp="${E(m.competitor ?? '')}" data-all="${m.competitor ? '' : '1'}">Unmute</button></td></tr>`).join('')}</table></details>` : '';
  if (!rows.length) return `<div class="ag-box"><h3>Competitor alerts</h3><p class="ag-note">No rival has overtaken a client since the last scans. You will see it here when one does.</p>${mutedList}</div>`;
  return `<div class="ag-box" style="border-color:#f0b4a8"><h3>Competitor alerts <span class="ag-tag off">${rows.length}</span></h3><p class="ag-sub">Rivals that now rank above your client in spots where your client was ahead at the previous scan.</p>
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
  <div class="ag-box"><h3>Competitor tracking</h3><p class="ag-sub">Who shows up around you, and whether they are gaining or losing ground between scans. Built from scans you already ran, so it costs no credits.</p>
   <label style="font-weight:600;font-size:12.5px">Scan series<select id="ag-ccombo" style="margin-left:6px;padding:6px 8px">${reports.combos.map((x, i) => `<option value="${i}"${i === compIdx ? ' selected' : ''}>${E(x.business_name)} · ${E(x.keyword)} · ${E(sched.platforms[x.platform] || x.platform)}</option>`).join('') || '<option value="">Run a scan first</option>'}</select></label>
   <div id="ag-comp">${compHtml()}</div></div>`;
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
   } else if (id === 'ag-rform') {
    const x = reports.combos[+document.getElementById('ag-rcombo').value];
    if (!x) throw Error('Run a scan first.');
    const r = await api('agency/reports', { business_id: x.business_id, keyword: x.keyword, platform: x.platform });
    try { await navigator.clipboard.writeText(location.origin + '/report/' + r.token); toast('Link created and copied.'); } catch (_) { toast('Link created.'); }
    await reload();
   }
  } catch (x) { const el = document.getElementById(id === 'ag-sform' ? 'ag-err' : id === 'ag-bform' ? 'ag-berr' : 'ag-rerr'); if (el) el.textContent = x.message; }
 });
 section.addEventListener('change', e => {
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
 new MutationObserver(() => { if (!section.hidden) { sched = reports = comp = alertsData = null; draw(); load(); } }).observe(section, { attributes: true, attributeFilter: ['hidden'] });
})();

// Keyword rank tracker: Google results and local pack position for each tracked keyword, checked weekly.
(() => {
 titles.ranktrack = ['Rank tracker', 'Track where your website ranks.', 'See your position in Google results and the local pack for every keyword, checked every week.'];
 const section = document.createElement('section');
 section.id = 'ranktrack-view'; section.hidden = true;
 document.getElementById('billing-view').after(section);
 const css = document.createElement('style');
 css.textContent = `.rt-box{background:#fff;border:1.5px solid rgba(13,14,15,.1);border-radius:14px;padding:18px 20px;margin:0 0 16px;max-width:900px}.rt-box h3{margin:0 0 4px}
 .rt-form{display:grid;grid-template-columns:1fr 1fr;gap:12px}.rt-form label{display:block;font-weight:600;font-size:12.5px}.rt-form input,.rt-form select,.rt-form textarea{width:100%;margin-top:4px;padding:8px 10px;font:inherit}
 .rt-tbl{width:100%;border-collapse:collapse;font-size:13.5px;margin-top:10px}.rt-tbl th,.rt-tbl td{text-align:left;padding:8px 9px;border-bottom:1px solid rgba(13,14,15,.1)}
 .rt-pos{font-weight:800;font-size:16px}.rt-up{color:#1b6b2f}.rt-down{color:#b3261e}.rt-note{font-size:12.5px;color:var(--muted);margin:6px 0 0}
 .rt-tag{display:inline-block;font-size:11px;font-weight:700;border-radius:99px;padding:2px 9px;background:#fff4e0;color:#b36b00}.rt-tag.live{background:#e8f5e9;color:#1b6b2f}
 @media(max-width:640px){.rt-form{grid-template-columns:1fr}}`;
 document.head.append(css);
 let data = null, bid = '', loading = false;
 const E = s => esc(String(s ?? ''));
 const pos = v => v == null ? '<span class="muted">not in top 30</span>' : `<span class="rt-pos">${v}</span>`;
 const packPos = v => v == null ? '<span class="muted">not in pack</span>' : `<span class="rt-pos">${v}</span>`;
 function delta(cur, prev) {   // lower position is better
  if (cur == null || prev == null || cur === prev) return '';
  return cur < prev ? ` <small class="rt-up">▲${prev - cur}</small>` : ` <small class="rt-down">▼${cur - prev}</small>`;
 }
 const day = s => s ? new Date(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—';
 function draw() {
  if (!data) { section.innerHTML = '<div class="rt-box">Loading…</div>'; return; }
  const t = data.tracker;
  if (!t) { section.innerHTML = '<div class="rt-box"><h3>Rank tracker</h3><p>Add a location first, then come back to track its keywords.</p></div>'; return; }
  const s = t.settings, cur = t.history[0], prev = t.history[1];
  const rows = s.keywords.map(k => { const a = cur && cur.results[k.id], p = prev && prev.results[k.id];
   return `<tr><td><b>${E(k.keyword)}</b></td><td>${a && !a.error ? (s.domain ? pos(a.organic) + delta(a.organic, p && p.organic) : '<span class="muted">add your website</span>') : (a && a.error ? `<small class="muted">${E(a.error)}</small>` : '<span class="muted">not checked yet</span>')}</td><td>${a && !a.error ? packPos(a.pack) + delta(a.pack, p && p.pack) : ''}</td><td><small>${(t.history.slice(0, 6).map(h => h.results[k.id] && h.results[k.id].organic != null ? h.results[k.id].organic : '–').reverse().join(' → '))}</small></td></tr>`; }).join('');
  section.innerHTML = `<div class="rt-box"><h3>Rank tracker <span class="rt-tag ${t.live ? 'live' : ''}">${t.live ? 'Real Google results' : 'Sample data'}</span></h3>
   <p class="muted" style="margin:0 0 12px">Checked every week from your location. Each keyword check uses ${t.credits_per_keyword} credits${t.limit ? `, up to ${t.limit} keywords per location` : ''}. ${t.live ? '' : 'Until real lookups open on your plan, the numbers are labelled samples and no credits are used.'}</p>
   <div class="rt-form"><label>Location<select id="rt-biz">${data.businesses.map(b => `<option value="${E(b.id)}" ${b.id === t.business.id ? 'selected' : ''}>${E(b.name)}</option>`).join('')}</select></label>
   <label>Website (domain to track)<input id="rt-domain" value="${E(s.domain || t.default_domain || '')}" placeholder="example.com"></label>
   <label style="grid-column:1/-1">Keywords, one per line<textarea id="rt-kws" rows="5" placeholder="emergency plumber&#10;water heater repair">${E(s.keywords.map(k => k.keyword).join('\n'))}</textarea></label></div>
   <p class="rt-note">About ${(t.weekly_credits || 0).toLocaleString()} credits a month for the keywords saved now. Last check: ${day(s.last_run)}. Next: ${s.active ? day(s.next_run) : 'paused'}.${s.last_note ? ' ' + E(s.last_note) : ''}</p>
   <p style="margin:10px 0 0"><button id="rt-save" class="primary">Save keywords</button> <button id="rt-run" class="secondary" ${s.keywords.length ? '' : 'disabled'}>Check now</button> <label style="display:inline-flex;gap:6px;align-items:center;font-weight:600;font-size:13px;margin-left:8px"><input type="checkbox" style="width:auto;margin:0" id="rt-active" ${s.active ? 'checked' : ''}> Check weekly</label></p><p class="ag-err" id="rt-msg"></p></div>
   ${s.keywords.length ? `<div class="rt-box"><h3>Positions</h3><table class="rt-tbl"><tr><th>Keyword</th><th>Google results</th><th>Local pack</th><th>Last checks (oldest → newest)</th></tr>${rows}</table><p class="rt-note">Green ▲ means moved up since the previous check. Local pack means the top 3 map listings shown above the normal results.</p></div>` : ''}`;
 }
 async function load(id) {
  if (loading) return; loading = true;
  try { data = await api('ranktrack' + (id ? '?business_id=' + encodeURIComponent(id) : '')); bid = data.tracker ? data.tracker.business.id : ''; }
  catch (x) { section.innerHTML = `<div class="rt-box">${E(x.message)}</div>`; loading = false; return; }
  loading = false; draw();
 }
 function form() { return { business_id: document.getElementById('rt-biz').value, domain: document.getElementById('rt-domain').value, keywords: document.getElementById('rt-kws').value, active: document.getElementById('rt-active').checked }; }
 section.addEventListener('change', e => { if (e.target.id === 'rt-biz') load(e.target.value); });
 section.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  const msg = document.getElementById('rt-msg');
  try {
   if (b.id === 'rt-save') { b.disabled = true; data.tracker = await api('ranktrack/save', form()); draw(); document.getElementById('rt-msg').textContent = 'Saved.'; }
   if (b.id === 'rt-run') { b.disabled = true; b.textContent = 'Checking…'; await api('ranktrack/save', form()); const r = await api('ranktrack/run', { business_id: form().business_id }); data.tracker = r; draw(); toast(r.message); if (typeof refresh === 'function') refresh(); }
  } catch (x) { b.disabled = false; b.textContent = b.id === 'rt-run' ? 'Check now' : 'Save keywords'; if (msg) msg.textContent = x.message; }
 });
 setInterval(() => {
  const nav = document.querySelector('nav[aria-label="Workspace"]');
  const ok = state?.account && (state.account.admin || ['starter', 'growth', 'agency'].includes(state.account.plan));
  const have = document.getElementById('nav-ranktrack');
  if (nav && ok && !have) { const btn = document.createElement('button'); btn.id = 'nav-ranktrack'; btn.dataset.view = 'ranktrack'; btn.innerHTML = '<b class="ico">↗</b><span>Rank tracker</span>'; nav.append(btn); }
  if (have && !ok) have.remove();
 }, 1000);
 new MutationObserver(() => { if (!section.hidden) { data = null; draw(); load(); } }).observe(section, { attributes: true, attributeFilter: ['hidden'] });
})();

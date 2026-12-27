// Search Console card for the Agency tab. Shows nothing at all until the server has Google keys configured.
(() => {
 const section = document.getElementById('agency-view');
 if (!section) return;
 let st = null, ideas = null, busy = false;
 const bid = () => (document.getElementById('business-select') || {}).value || '';
 const bizName = () => { const s = document.getElementById('business-select'); return s && s.selectedOptions[0] ? s.selectedOptions[0].textContent : 'this location'; };
 const card = () => document.getElementById('ag-gsc');
 function html() {
  if (!st) return '<p class="ag-sub">Loading…</p>';
  if (st.error && !st.sites.length && st.connected) return `<p class="ag-note">${esc(st.error)}</p><button class="ghost" data-gsc="connect">Reconnect Google</button>`;
  if (!st.connected) return `<p class="ag-sub">Connect the Google account that manages your clients' websites. We ask for <b>read-only</b> access to Search Console, never to change anything. It is free and uses no credits.</p><button class="primary" data-gsc="connect">Connect Google Search Console</button>`;
  const opts = st.sites.map(s => `<option value="${esc(s.site)}"${s.site === st.site ? ' selected' : ''}>${esc(s.site)}</option>`).join('');
  const pick = `<label class="ag-sub" style="display:block;margin:6px 0">Website for ${esc(bizName())}<br><select id="gsc-site"><option value="">Choose a site…</option>${opts}</select></label>`;
  let body = '';
  if (st.site) {
   body = `<button class="ghost" data-gsc="ideas">Find keyword ideas from real searches</button>`;
   if (ideas) body += ideas.error ? `<p class="ag-note">${esc(ideas.error)}</p>` : (ideas.ideas.length ? `<table class="ag-table" style="margin-top:10px"><tr><th>Search people used</th><th>Shown</th><th>Clicks</th><th>Web position</th><th></th></tr>${ideas.ideas.map((i, n) => `<tr><td>${esc(i.keyword)}<div class="ag-sub">${esc(i.why)}</div></td><td>${i.impressions}</td><td>${i.clicks}</td><td>${i.position}</td><td><button class="ghost" data-gsc-use="${n}">Use keyword</button></td></tr>`).join('')}</table>` : '<p class="ag-note">No new searches with enough impressions in the last 28 days.</p>');
  }
  return pick + body + `<p style="margin-top:10px"><button class="ghost" data-gsc="disconnect">Disconnect Google</button></p>`;
 }
 function draw() { const c = card(); if (c) c.querySelector('.gsc-body').innerHTML = html(); }
 async function load() {
  try { st = await api('agency/gsc?business_id=' + encodeURIComponent(bid())); } catch (e) { st = null; return remove(); }
  if (!st.configured) return remove();
  draw(); decorate();
 }
 function remove() { const c = card(); if (c) c.remove(); }
 function mount() {
  if (section.hidden || card()) return;
  const d = document.createElement('div'); d.id = 'ag-gsc'; d.className = 'ag-box';
  d.innerHTML = '<h3>Google Search Console</h3><p class="ag-sub" style="margin-top:0">Free, no credits.</p><div class="gsc-body"></div>';
  section.appendChild(d); ideas = null; load();
 }
 function decorate() {
  if (!st || !st.site) return;
  document.querySelectorAll('#ag-plan > div:not([data-gscp])').forEach(d => {
   const b = d.querySelector('b'); if (!b) return; d.dataset.gscp = '1';
   const w = document.createElement('div'); w.style.marginTop = '8px';
   w.innerHTML = `<button class="ghost" type="button" data-gsc-page="${esc(b.textContent)}">Check this page on Google</button><div class="gsc-pg ag-sub"></div>`;
   d.appendChild(w);
  });
 }
 new MutationObserver(() => { mount(); decorate(); }).observe(section, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
 section.addEventListener('change', async e => {
  if (e.target.id !== 'gsc-site' || !e.target.value) return;
  try { await api('agency/gsc/site', { business_id: bid(), site: e.target.value }); st.site = e.target.value; ideas = null; draw(); decorate(); } catch (x) { toast(x.message); }
 });
 section.addEventListener('click', async e => {
  const b = e.target.closest('[data-gsc],[data-gsc-use],[data-gsc-page]'); if (!b || busy) return;
  busy = true;
  try {
   if (b.dataset.gscPage) {
    const out = b.parentElement.querySelector('.gsc-pg'); out.textContent = 'Checking…';
    const r = await api('agency/gsc/pages?business_id=' + encodeURIComponent(bid()) + '&area=' + encodeURIComponent(b.dataset.gscPage)).catch(x => ({ error: x.message }));
    out.innerHTML = r.error ? esc(r.error) : (r.pages.length ? r.pages.map(p => `<div><a href="${esc(p.page)}" target="_blank" rel="noopener">${esc(p.page)}</a>: ${p.impressions} views on Google, ${p.clicks} clicks, average position ${p.position}${p.top_query ? ` (top search: ${esc(p.top_query)})` : ''}${p.position > 10 ? '. Not on page 1 yet: strengthen this page.' : ''}</div>`).join('') : 'No page for this area has appeared in Google results in the last 28 days. It may be missing, not indexed, or too thin: create or improve it first.');
   }
   else if (b.dataset.gscUse) { const k = ideas.ideas[+b.dataset.gscUse].keyword, f = document.getElementById('keyword'); if (f) { f.value = k; f.dispatchEvent(new Event('input', { bubbles: true })); } toast('Keyword added to the scan form: ' + k); }
   else if (b.dataset.gsc === 'connect') { const r = await api('agency/gsc/connect', {}); location.href = r.url; }
   else if (b.dataset.gsc === 'disconnect') { if (!confirm('Disconnect Google? Saved site choices are removed.')) return; await api('agency/gsc/disconnect', {}); await load(); }
   else if (b.dataset.gsc === 'ideas') { b.disabled = true; ideas = await api('agency/gsc/ideas?business_id=' + encodeURIComponent(bid())).catch(x => ({ error: x.message })); draw(); }
  } catch (x) { toast(x.message); } finally { busy = false; }
 });
 if (new URLSearchParams(location.search).get('gsc')) { toast(location.search.includes('gsc=1') ? 'Google Search Console connected.' : 'Google did not connect. Please try again.'); }
})();

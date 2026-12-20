// Admin "View as": see exactly what a customer sees on each plan, or what a real customer sees. Read-only and bannered.
(() => {
 const viewing = sessionStorage.getItem('glViewAs');
 const E = s => esc(String(s ?? ''));
 const css = document.createElement('style');
 css.textContent = `.va-bar{position:fixed;top:0;left:0;right:0;z-index:9999;background:#0d0e0f;color:#fff;padding:9px 16px;display:flex;gap:12px;align-items:center;justify-content:center;font-size:14px;box-shadow:0 2px 10px rgba(0,0,0,.3)}
 .va-bar b{color:#ffcf5c}.va-bar button{background:#fff;color:#0d0e0f;border:0;border-radius:99px;padding:6px 14px;font-weight:700;cursor:pointer}
 body.va-on{padding-top:44px}
 .va-plans{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;margin:0 0 18px}
 .va-card{background:#fff;border:1.5px solid rgba(13,14,15,.1);border-radius:14px;padding:14px 16px}.va-card h4{margin:0 0 4px}.va-card p{margin:2px 0 10px;font-size:12.5px;color:var(--muted)}.va-card select{width:100%;padding:7px;margin:0 0 8px}
 .va-box{background:#fff;border:1.5px solid rgba(13,14,15,.1);border-radius:14px;padding:16px 18px;margin:0 0 16px}
 .va-tbl{width:100%;border-collapse:collapse;font-size:13px}.va-tbl th,.va-tbl td{text-align:left;padding:7px 9px;border-bottom:1px solid rgba(13,14,15,.1);vertical-align:top}
 .va-tag{display:inline-block;font-size:11px;font-weight:700;border-radius:99px;padding:2px 8px;background:#e8f0fe;color:#1a56c4;margin-left:6px}`;
 document.head.append(css);

 if (viewing) {
  document.body.classList.add('va-on');
  const bar = document.createElement('div');
  bar.className = 'va-bar'; bar.setAttribute('role', 'status');
  bar.innerHTML = `<span>Viewing as <b>${E(sessionStorage.getItem('glViewLabel') || 'a customer')}</b>, read-only. Nothing you click here spends credits or changes data.</span><button type="button" id="va-exit">Exit to Admin</button>`;
  document.body.prepend(bar);
  // Switch plan or customer without leaving the preview.
  const sw = document.createElement('select'); sw.id = 'va-switch'; sw.title = 'Switch preview'; sw.style.cssText = 'padding:5px 8px;border-radius:8px;max-width:220px';
  sw.innerHTML = '<option value="">Switch to…</option>';
  bar.insertBefore(sw, document.getElementById('va-exit'));
  sw.addEventListener('focus', async () => {
   if (sw.dataset.loaded) return; sw.dataset.loaded = '1';
   try {
    const t = await api('admin/view-as/targets');
    sw.innerHTML = '<option value="">Switch to…</option><optgroup label="Plans (sample data)">' + t.plans.map(p => `<option value="plan:${E(p.id)}:fresh">${E(p.name)}</option>`).join('') + '</optgroup><optgroup label="Customers">' + t.customers.map(c => `<option value="customer:${E(c.id)}">${E(c.name)} (${E(c.email)})</option>`).join('') + '</optgroup>';
   } catch (_) { sw.dataset.loaded = ''; }
  });
  sw.addEventListener('change', async () => {
   if (!sw.value) return;
   try { const r = await api('admin/view-as/start', { view: sw.value }); sessionStorage.setItem('glViewAs', r.view); sessionStorage.setItem('glViewLabel', r.label); location.reload(); }
   catch (x) { toast(x.message); }
  });
  document.getElementById('va-exit').onclick = () => { ['glViewAs', 'glViewLabel', 'glViewTab'].forEach(k => sessionStorage.removeItem(k)); sessionStorage.setItem('glGoAdmin', '1'); location.reload(); };
  const tab = sessionStorage.getItem('glViewTab');
  if (tab) { sessionStorage.removeItem('glViewTab'); const t = setInterval(() => { const b = document.getElementById('nav-' + tab); if (b) { clearInterval(t); b.click(); } }, 400); setTimeout(() => clearInterval(t), 15000); }
  return;
 }

 titles.viewas = ['Admin', 'View as a customer.', 'Preview exactly what customers see on each plan, or what one real customer sees. Read-only: no credits are spent and nothing is changed.'];
 const section = document.createElement('section');
 section.id = 'viewas-view'; section.hidden = true;
 document.getElementById('billing-view').after(section);
 let data = null, log = null, search = '', loading = false;

 async function start(view, label, tab) {
  try {
   const r = await api('admin/view-as/start', { view });
   sessionStorage.setItem('glViewAs', r.view); sessionStorage.setItem('glViewLabel', r.label); if (tab) sessionStorage.setItem('glViewTab', tab);
   location.reload();
  } catch (e) { toast(e.message); }
 }
 function draw() {
  if (!data) { section.innerHTML = '<p class="muted">Loading…</p>'; return; }
  const plans = data.plans.map(p => `<div class="va-card"><h4>${E(p.name)} <span class="va-tag">sample data</span></h4><p>$${p.price.toFixed(2)} USD/mo · ${p.credits.toLocaleString()} credits · ${p.locations} locations</p><select data-usage="${E(p.id)}"><option value="fresh">Fresh month</option><option value="warn">85% of credits used (warnings)</option><option value="out">Credits used up</option></select><button type="button" class="primary" data-vaplan="${E(p.id)}">View as ${E(p.name)}</button></div>`).join('');
  const m = data.matrix, ids = data.plans;
  const matrix = `<div class="va-box"><h3 style="margin-top:0">What each plan includes</h3><table class="va-tbl"><thead><tr><th></th>${ids.map(p => `<th>${E(p.name)}</th>`).join('')}</tr></thead><tbody>${m.rows.map(r => `<tr><td><b>${E(r.label)}</b></td>${ids.map(p => `<td>${E(r.values[p.id])}</td>`).join('')}</tr>`).join('')}</tbody></table><p class="muted" style="font-size:12px;margin:8px 0 0">${E(m.note)} There is no free or trial plan yet.</p></div>`;
  const q = search.toLowerCase();
  const custs = data.customers.filter(c => !q || (c.name + ' ' + c.email).toLowerCase().includes(q));
  const rows = custs.map(c => `<tr><td>${E(c.name)}<br><small class="muted">${E(c.email)}</small></td><td>${E(c.plan)}</td><td>${c.affiliate ? '<span class="va-tag">affiliate</span>' : ''}</td><td><button type="button" data-cust="${E(c.id)}">View account</button>${c.affiliate ? ` <button type="button" data-aff="${E(c.id)}">View affiliate dashboard</button>` : ''}</td></tr>`).join('');
  const lg = (log || []).length ? `<table class="va-tbl"><thead><tr><th>When</th><th>Admin</th><th>Viewed</th></tr></thead><tbody>${log.map(l => `<tr><td>${E(String(l.at).replace('T', ' ').slice(0, 16))} UTC</td><td>${E(l.admin)}</td><td>${E(l.target)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No customer views yet.</p>';
  section.innerHTML = `<div class="va-plans">${plans}</div>${matrix}<div class="va-box"><h3 style="margin-top:0">View a real customer</h3><p class="muted" style="font-size:12.5px">Read-only. Every customer view is logged below.</p><input id="va-search" type="search" placeholder="Search name or email" value="${E(search)}" style="padding:8px 12px;margin:0 0 10px;width:100%;max-width:340px">${rows ? `<table class="va-tbl"><tbody>${rows}</tbody></table>` : '<p class="muted">No customers match.</p>'}</div><div class="va-box"><h3 style="margin-top:0">Customer view log</h3>${lg}</div>`;
  const s = document.getElementById('va-search'); if (s && search) { s.focus(); s.setSelectionRange(search.length, search.length); }
 }
 async function load() {
  if (loading) return; loading = true;
  try { [data, log] = await Promise.all([api('admin/view-as/targets'), api('admin/view-as/log').then(r => r.log)]); draw(); }
  catch (e) { section.innerHTML = '<p class="muted">Could not load. ' + E(e.message) + '</p>'; }
  finally { loading = false; }
 }
 section.addEventListener('click', e => {
  const p = e.target.closest('[data-vaplan]');
  if (p) { const usage = section.querySelector(`[data-usage="${p.dataset.vaplan}"]`).value; return start(`plan:${p.dataset.vaplan}:${usage}`); }
  const c = e.target.closest('[data-cust]'); if (c) return start('customer:' + c.dataset.cust);
  const a = e.target.closest('[data-aff]'); if (a) return start('customer:' + a.dataset.aff, null, 'affiliate');
 });
 section.addEventListener('input', e => { if (e.target.id === 'va-search') { search = e.target.value; draw(); } });
 setInterval(() => {
  const nav = document.querySelector('nav[aria-label="Workspace"]');
  const admin = !!state?.account?.admin;
  let btn = document.getElementById('nav-viewas');
  if (admin && nav && !btn) { btn = document.createElement('button'); btn.id = 'nav-viewas'; btn.dataset.view = 'viewas'; btn.innerHTML = '<b class="ico">◉</b><span>View as</span>'; nav.append(btn); }
  if (!admin && btn) btn.remove();
  if (admin && sessionStorage.getItem('glGoAdmin')) { sessionStorage.removeItem('glGoAdmin'); document.getElementById('nav-viewas')?.click(); }
 }, 700);
 new MutationObserver(() => { if (!section.hidden) load(); }).observe(section, { attributes: true, attributeFilter: ['hidden'] });
})();

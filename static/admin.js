// Admin section (owner only): subscriptions, MRR, credits, customers. Scans and economics tabs are added in later stages.
(() => {
 titles.admin = ['Admin', 'Your business at a glance.', 'Subscriptions, credits, customers and scans across every account. Only you can see this.'];
 const section = document.createElement('section');
 section.id = 'admin-view'; section.hidden = true;
 document.getElementById('billing-view').after(section);
 const money = n => '$' + Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
 const num = n => Number(n || 0).toLocaleString();
 const css = document.createElement('style');
 css.textContent = `.adm-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:0 0 22px}
 .adm-card{background:#fff;border:1.5px solid rgba(13,14,15,.1);border-radius:14px;padding:14px 16px}
 .adm-card small{display:block;color:var(--muted);font-size:11.5px;font-weight:600;text-transform:uppercase;letter-spacing:.04em}
 .adm-card b{display:block;font-size:24px;margin-top:4px}
 .adm-card span{font-size:12px;color:var(--muted)}
 .adm-card.warn{border-color:#c4452a}.adm-card.warn b{color:#c4452a}
 .adm-table{width:100%;border-collapse:collapse;font-size:13px}
 .adm-table th,.adm-table td{text-align:left;padding:8px 10px;border-bottom:1px solid rgba(13,14,15,.1);vertical-align:top}
 .adm-table th{cursor:pointer;white-space:nowrap}
 .adm-table tr.neg td{background:#fdecea}
 .adm-bar{height:6px;border-radius:4px;background:rgba(13,14,15,.1);margin-top:5px;min-width:70px}.adm-bar i{display:block;height:100%;border-radius:4px;background:#2e7d32}.adm-bar i.hi{background:#e08a00}.adm-bar i.max{background:#c4452a}
 .adm-note{font-size:12px;color:var(--muted);margin:10px 0 0}
 .adm-tag{display:inline-block;font-size:11px;font-weight:700;border-radius:99px;padding:2px 8px;background:#fdecea;color:#c4452a;margin-left:6px}
 .adm-tag.ok{background:#e8f5e9;color:#1e8e3e}`;
 document.head.append(css);

 let data = null, loadedAt = 0, loading = false, sortKey = 'revenue', sortDir = -1, search = '';
 const revenue = c => c.plan_price + c.pack_revenue;
 const sorters = { name: c => c.name.toLowerCase(), plan: c => c.plan_price, packs: c => c.packs, bought: c => c.credits_bought, revenue, usage: c => c.usage_pct, cost: c => c.month_cost, margin: c => c.month_margin, last: c => c.last_scan || '' };

 function cards(k) {
  const card = (label, value, sub, cls) => `<div class="adm-card ${cls || ''}"><small>${label}</small><b>${value}</b><span>${sub || ''}</span></div>`;
  return `<div class="adm-cards">
   ${card('MRR (demo)', money(k.mrr), 'ARPU ' + money(k.arpu))}
   ${card('Subscriptions', num(k.paying_accounts), num(k.accounts) + ' accounts incl. yours')}
   ${card('Active, last 30 days', num(k.active_30d), num(k.inactive_30d) + ' inactive (' + k.churn_risk_pct + '% churn risk)', k.churn_risk_pct >= 40 ? 'warn' : '')}
   ${card('Credits bought', num(k.credits_bought), num(k.packs) + ' packs · ' + money(k.pack_revenue))}
   ${card('Credits used this month', num(k.credits_used_month), 'of ' + num(k.allowance_total) + ' plan credits')}
   ${card('Provider cost this month', money(k.month_cost), 'all time ' + money(k.provider_cost))}
   ${card('Negative-margin customers', num(k.negative_margin), 'this month', k.negative_margin ? 'warn' : '')}
  </div>`;
 }
 function plansTable(plans) {
  return `<h3 style="margin:0 0 8px">Subscriptions by plan</h3><table class="adm-table" style="max-width:560px;margin-bottom:26px"><thead><tr><th>Plan</th><th>Price</th><th>Customers</th><th>MRR</th></tr></thead><tbody>${plans.map(p => `<tr><td>${esc(p.name)}</td><td>${money(p.price)}</td><td>${p.count}</td><td>${money(p.mrr)}</td></tr>`).join('')}</tbody></table>`;
 }
 function customersTable(list) {
  const q = search.trim().toLowerCase();
  const rows = list.filter(c => !q || c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q))
   .sort((a, b) => { const f = sorters[sortKey] || revenue, x = f(a), y = f(b); return (x > y ? 1 : x < y ? -1 : 0) * sortDir; });
  const th = (k, label) => `<th data-sort="${k}">${label}${sortKey === k ? (sortDir > 0 ? ' ▲' : ' ▼') : ''}</th>`;
  const body = rows.map(c => {
   const last = c.last_scan ? new Date(c.last_scan).toLocaleDateString() : '—';
   const bar = `<div class="adm-bar"><i class="${c.usage_pct >= 100 ? 'max' : c.usage_pct >= 80 ? 'hi' : ''}" style="width:${Math.min(100, c.usage_pct)}%"></i></div>`;
   return `<tr class="${c.negative ? 'neg' : ''}"><td>${esc(c.name)}<br><small class="muted">${esc(c.email)}${c.admin ? ' · you (owner)' : ''}</small></td>
    <td>${esc(c.plan)}<br><small class="muted">${money(c.plan_price)}/mo</small></td><td>${c.packs}</td><td>${num(c.credits_bought)}<br><small class="muted">${money(c.pack_revenue)}</small></td>
    <td>${money(revenue(c))}</td><td>${num(c.used_month)} / ${num(c.allowance)} (${c.usage_pct}%)${bar}</td><td>${money(c.month_cost)}</td>
    <td><strong>${money(c.month_margin)}</strong>${c.negative ? '<span class="adm-tag">negative</span>' : ''}</td><td>${c.scans}<br><small class="muted">${last}${c.active ? '' : ' · inactive'}</small></td></tr>`;
  }).join('');
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:8px"><h3 style="margin:0">Customers</h3><input id="adm-search" placeholder="Search name or email" value="${esc(search)}" style="padding:8px 12px;width:240px;max-width:100%"></div>
   <div style="overflow-x:auto"><table class="adm-table"><thead><tr>${th('name', 'Customer')}${th('plan', 'Plan')}${th('packs', 'Packs')}${th('bought', 'Credits bought')}${th('revenue', 'Revenue')}${th('usage', 'Credits used (month)')}${th('cost', 'Provider cost (month)')}${th('margin', 'Margin (month)')}${th('last', 'Scans · last')}</tr></thead><tbody>${body || '<tr><td colspan="9" class="muted">No customers match.</td></tr>'}</tbody></table></div>`;
 }
 function draw() {
  if (!data) return;
  const focus = document.activeElement && document.activeElement.id === 'adm-search';
  section.innerHTML = cards(data.kpis) + plansTable(data.plans) + customersTable(data.customers) + `<p class="adm-note">${esc(data.note)}</p>`;
  if (focus) { const i = document.getElementById('adm-search'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
 }
 section.addEventListener('click', e => { const t = e.target.closest('th[data-sort]'); if (!t) return; const k = t.dataset.sort; if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = k === 'name' ? 1 : -1; } draw(); });
 section.addEventListener('input', e => { if (e.target.id === 'adm-search') { search = e.target.value; draw(); } });

 async function load() {
  if (loading) return; loading = true;
  try { data = await api('admin/overview'); loadedAt = Date.now(); draw(); } catch (e) { section.innerHTML = '<p class="muted">Could not load the admin data. ' + esc(e.message) + '</p>'; } finally { loading = false; }
 }

 // Show the nav button for the owner only, and refresh while the section is open.
 setInterval(() => {
  const nav = document.querySelector('nav[aria-label="Workspace"]');
  const admin = !!state?.account?.admin;
  let btn = document.getElementById('nav-admin');
  if (admin && nav && !btn) { btn = document.createElement('button'); btn.id = 'nav-admin'; btn.dataset.view = 'admin'; btn.innerHTML = '<b class="ico">★</b><span>Admin</span>'; nav.append(btn); }
  if (!admin && btn) btn.remove();
  if (admin && !section.hidden && Date.now() - loadedAt > 30000) load();
 }, 1000);
 new MutationObserver(() => { if (!section.hidden && !data) load(); }).observe(section, { attributes: true, attributeFilter: ['hidden'] });
})();

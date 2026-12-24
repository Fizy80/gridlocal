// Agency-only features, read from /api/plan-matrix so this stays in sync with Admin and the Plans page:
//  1. Plans page: an "Only on Agency" group with an upgrade button.
//  2. Inside Starter and Growth accounts: the same features locked (greyed, with an Agency badge) that lead to the upgrade.
(() => {
 const $ = id => document.getElementById(id);
 const E = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
 let rows = null, loading = false;
 const S = () => (typeof state === 'undefined' ? null : state);
 async function load() {
  if (rows || loading) return;
  loading = true;
  try { const m = await api('plan-matrix'); rows = (m.rows || []).filter(r => r.exclusive); } catch (_) { rows = null; }
  loading = false;
 }
 const tag = r => r.status === 'live' ? '<span class="ag-tag live">Included</span>' : '<span class="ag-tag">Coming soon</span>';
 const upgradeBtn = (st, cls) => {
  const stripe = st.stripe && st.stripe.enabled;
  return `<button type="button" class="${cls}" ${stripe ? 'data-checkout-plan="agency"' : 'data-plan="agency"'}>Upgrade to Agency</button>`;
 };
 function plansSection() {
  const st = S(), plans = $('plans');
  let el = $('agency-only');
  if (!st || !st.account || !plans || !rows || !rows.length) { if (el) el.remove(); return; }
  const here = st.account.plan === 'agency' || st.account.admin, ag = st.plans.agency, cur = st.plans[st.account.plan];
  const key = [st.account.plan, rows.map(r => r.status).join(''), !!(st.stripe && st.stripe.enabled)].join('|');
  if (!el) { el = document.createElement('section'); el.id = 'agency-only'; const cmp = $('lp-compare') || document.querySelector('#plans ~ .notice, #plans ~ section'); plans.after(el); }
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  const diff = cur && ag ? `<p class="muted" style="margin:0 0 14px">Already included in Agency: up to <b>${ag.locations}</b> business locations (your plan: ${cur.locations}) and <b>${ag.credits.toLocaleString()}</b> credits a month (your plan: ${cur.credits.toLocaleString()}).</p>` : '';
  el.innerHTML = `<div class="ag-box"><div class="ag-head"><div><span class="eyebrow">AGENCY</span><h2 style="font-family:var(--display);font-weight:400;text-transform:uppercase;font-size:30px;margin:6px 0 4px">Only on Agency</h2><p class="muted" style="margin:0 0 12px">Built for agencies running rankings for many clients. These features are not part of Starter or Growth.</p></div>${here ? '<span class="ag-tag live">Your plan</span>' : upgradeBtn(st, 'primary')}</div>${here ? '' : diff}
   <div class="ag-grid">${rows.map(r => `<div class="ag-item"><b>${E(r.label)}</b> ${tag(r)}<p>${E(r.desc)}</p></div>`).join('')}</div>
   <p class="tiny muted" style="margin:12px 0 0">Features marked Coming soon are being built; Agency customers get them as they ship (the white-label domain add-on is priced separately). Billing period follows the toggle above.</p></div>`;
 }
 function lockedPanel() {
  const st = S(), host = $('overview-view');
  let el = $('agency-locked');
  const show = st && st.account && !st.account.admin && (st.account.plan === 'starter' || st.account.plan === 'growth') && rows && rows.length;
  if (!show || !host) { if (el) el.remove(); return; }
  if (!el) {
   el = document.createElement('section'); el.id = 'agency-locked'; el.className = 'ag-locked';
   const anchor = host.querySelector('.bottom-note'); anchor ? anchor.before(el) : host.append(el);
   el.addEventListener('click', e => { if (e.target.closest('[data-ag-go]')) { view('billing'); setTimeout(() => { const t = $('agency-only'); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 120); } });
  }
  const key = st.account.plan + rows.map(r => r.status).join('');
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.innerHTML = `<div class="ag-head"><div><span class="eyebrow">MORE WITH AGENCY</span><h3 style="margin:6px 0 2px">Tools for agencies, locked on your plan</h3></div><button type="button" class="secondary" data-ag-go>See Agency ↗</button></div>
   <div class="ag-grid">${rows.map(r => `<button type="button" class="ag-item locked" data-ag-go aria-label="${E(r.label)}, Agency only"><span class="ag-lock" aria-hidden="true">🔒</span><b>${E(r.label)}</b> <span class="ag-badge">Agency</span><p>${E(r.desc)}</p></button>`).join('')}</div>`;
 }
 setInterval(async () => { try { await load(); plansSection(); lockedPanel(); } catch (_) {} }, 1200);
})();

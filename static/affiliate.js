// Affiliate program: every user can apply and get a tracked link; the owner also sees partner management.
(() => {
 titles.affiliate = ['Affiliate', 'Earn by referring customers.', 'Share your link. You earn 25% of our gross profit on each payment from customers you refer, for their first 12 months.'];
 const section = document.createElement('section');
 section.id = 'affiliate-view'; section.hidden = true;
 document.getElementById('billing-view').after(section);
 const css = document.createElement('style');
 css.textContent = `.aff-box{background:#fff;border:1.5px solid rgba(13,14,15,.1);border-radius:14px;padding:18px 20px;margin:0 0 16px;max-width:760px}
 .aff-box h3{margin:0 0 8px}.aff-box ul{margin:6px 0 0 18px;padding:0;font-size:13.5px}
 .aff-link{display:flex;gap:8px;margin:8px 0}.aff-link input{flex:1;padding:9px 12px}
 .aff-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px;margin:12px 0}
 .aff-stats div{background:rgba(13,14,15,.04);border-radius:10px;padding:10px 12px}.aff-stats b{display:block;font-size:22px}.aff-stats small{color:var(--muted);font-size:11.5px;text-transform:uppercase}
 .aff-form label{display:block;font-weight:600;font-size:13px;margin:10px 0 4px}.aff-form input[type=email]{width:100%;max-width:380px;padding:9px 12px}
 .aff-tag{display:inline-block;font-size:11px;font-weight:700;border-radius:99px;padding:2px 9px;background:#fff4e0;color:#b36b00}.aff-tag.approved{background:#e8f5e9;color:#1e8e3e}.aff-tag.suspended{background:#fdecea;color:#c4452a}
 .aff-tbl{width:100%;border-collapse:collapse;font-size:13px}.aff-tbl th,.aff-tbl td{text-align:left;padding:7px 9px;border-bottom:1px solid rgba(13,14,15,.1)}`;
 document.head.append(css);
 let data = null, admin = null, loading = false, loadedAt = 0;
 const E = s => esc(String(s ?? ''));

 function stats(a) {
  return `<div class="aff-stats"><div><small>Clicks</small><b>${a.clicks}</b></div><div><small>Signups</small><b>${a.signups}</b></div><div><small>Paying</small><b>${a.paying}</b></div><div><small>Pending</small><b>$${a.pending_earnings.toFixed(2)}</b></div><div><small>Approved, unpaid</small><b>$${(a.owed || 0).toFixed(2)}</b></div><div><small>Paid</small><b>$${(a.paid || 0).toFixed(2)}</b></div></div><p class="muted" style="font-size:12px">Demo figures from demo purchases. ${E(a.payout_note || '')}</p>`;
 }

 const LOGO = c => `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="64" viewBox="0 0 240 64"><rect width="240" height="64" rx="12" fill="${c[0]}"/><g stroke="${c[1]}" stroke-width="2" fill="none"><rect x="14" y="14" width="36" height="36" rx="4"/><path d="M26 14v36M38 14v36M14 26h36M14 38h36"/></g><circle cx="38" cy="26" r="5" fill="#ff7a1a"/><text x="62" y="41" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="700" fill="${c[1]}">Gridlocal</text></svg>`;
 const dl = (svg, name) => `<a download="${name}" href="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}">Download ${name}</a>`;
 function kitBox(a) {
  const link = a.link;
  const pitch = [
   ['Short pitch', `Gridlocal shows exactly where a local business ranks on Google Maps, Apple Maps and AI answers, block by block across a city grid. Cheaper than Local Falcon, with AI search tracking built in. Try it: ${link}`],
   ['Tweet / post', `Want to see how your business really ranks across town, not just from your office? Gridlocal maps it on a grid, including AI Mode and AI Overviews. ${link}`],
   ['Email blurb', `I have been using Gridlocal to check local rankings on a map grid. It covers Google Maps, Apple Maps and AI answers at about 20% less than Local Falcon. You can look around with a free demo workspace here: ${link}`]];
  return `<div class="aff-box"><h3>Affiliate kit</h3><p class="muted" style="font-size:12.5px">Your tracked link already sends visitors to a free demo workspace, so they can try a scan before paying. Please do not bid on the Gridlocal name in ads or claim to be Gridlocal.</p>${pitch.map(([t, x], i) => `<p style="margin:12px 0 4px"><b>${t}</b> <button type="button" class="secondary small" data-copy="${i}">Copy</button></p><textarea readonly rows="3" id="aff-pitch-${i}" style="width:100%;font-size:13px;padding:8px">${E(x)}</textarea>`).join('')}<p style="margin-top:12px"><b>Logos</b><br>${dl(LOGO(['#0d0e0f', '#ffffff']), 'gridlocal-logo-dark.svg')} · ${dl(LOGO(['#ffffff', '#0d0e0f']), 'gridlocal-logo-light.svg')}</p></div>`;
 }
 function referred(a) {
  const rows = (a.referrals || []).map(r => `<tr><td>${E(r.when)}</td><td>${E(r.who)}</td><td>${E(r.plan)}</td><td>${E(r.status)}</td></tr>`).join('');
  return `<div class="aff-box"><h3>Your referrals</h3>${rows ? `<table class="aff-tbl"><thead><tr><th>Signed up</th><th>Customer</th><th>Plan</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="muted">No signups yet. Share your link to get started.</p>'}</div>`;
 }
 let stmt = null;
 function statementBox() {
  if (!stmt) return '<div class="aff-box"><h3>Monthly statement</h3><p class="muted">Loading…</p></div>';
  const opts = (stmt.months.length ? stmt.months : [stmt.month]).map(m => `<option value="${E(m)}" ${m === stmt.month ? 'selected' : ''}>${E(m)}</option>`).join('');
  const rows = stmt.rows.map(r => `<tr><td>${E(r.customer)}</td><td>$${r.revenue.toFixed(2)}</td><td>$${r.provider_cost.toFixed(2)}</td><td>$${r.gross_profit.toFixed(2)}</td><td><b>$${r.commission.toFixed(2)}</b></td><td>${E(r.status)}</td></tr>`).join('');
  return `<div class="aff-box" style="max-width:none"><h3>Monthly statement <span class="aff-tag">demo</span></h3><p><select id="aff-month">${opts}</select> <button type="button" class="secondary small" id="aff-csv">Download CSV</button></p>${rows ? `<table class="aff-tbl"><thead><tr><th>Customer</th><th>Payment (this month)</th><th>Provider cost</th><th>Gross profit</th><th>Your 25%</th><th>Status</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td colspan="4"><b>Total</b></td><td colspan="2"><b>$${stmt.total.toFixed(2)}</b></td></tr></tfoot></table>` : '<p class="muted">No commission this month yet.</p>'}<p class="muted" style="font-size:12px">${E(stmt.note)}</p></div>`;
 }
 function mine() {
  const a = data && data.affiliate;
  const terms = `<ul><li>25% of gross profit (their payment minus the provider cost of their scans) on each collected payment for 12 months.</li><li>Commissions are calculated and paid in US dollars (USD).</li><li>Before your first payout we may ask for a tax form: W-9 for US partners, W-8 for partners outside the US. Payouts are held until it is received.</li><li>Customers you refer get 500 bonus credits (valid 30 days) after their first payment. It costs you nothing.</li><li>60-day tracking cookie. One commission per customer: the first valid referral wins.</li><li>No self-referrals and no bidding on the Gridlocal brand name in ads.</li><li>Refunds and chargebacks are clawed back.</li><li>Payouts: $50 minimum, monthly, about 30 days after collection, by Interac e-transfer (Canada only).</li></ul>`;
  if (!a) return `<div class="aff-box"><h3>Join the affiliate program</h3>${terms}<form class="aff-form" id="aff-apply"><label for="aff-email">Payout email</label><input id="aff-email" type="email" required maxlength="254" placeholder="you@example.com"><label style="font-weight:400"><input type="checkbox" id="aff-agree"> I agree to the terms above.</label><p><button class="primary" type="submit">Apply</button></p><p class="muted" id="aff-err" style="color:#c4452a"></p></form></div>`;
  return `<div class="aff-box"><h3>Your link <span class="aff-tag ${E(a.status)}">${E(a.status)}</span></h3>${a.status === 'pending' ? '<p class="muted">Your application is waiting for approval. Your link already tracks clicks and signups, and earnings count once you are approved.</p>' : ''}${a.status === 'suspended' ? '<p class="muted">This affiliate account is suspended. Contact support.</p>' : ''}<div class="aff-link"><input readonly id="aff-url" value="${E(a.link)}"><button type="button" id="aff-copy">Copy link</button></div><div class="aff-link" style="align-items:center"><span style="font-size:13px;font-weight:600">Your referral code</span><input readonly id="aff-code" value="${E(a.code)}" style="max-width:160px;font-family:monospace;font-size:18px;font-weight:700;letter-spacing:1px"><button type="button" id="aff-copy-code">Copy code</button></div><p class="muted" style="font-size:12.5px;margin:0">Customers can click your link or type this code in the Referral code box when they create an account.</p>${stats(a)}<p class="muted" style="font-size:12.5px">${E(a.payout_note)} Flagged signups (same email or network as you) are not counted: ${a.flagged}.</p>
  <form class="aff-form" id="aff-apply"><label for="aff-email">Payout email</label><input id="aff-email" type="email" required maxlength="254" value="${E(a.payout_email)}"><input type="hidden" id="aff-agree" value="1"> <button type="submit">Update</button><p class="muted" id="aff-err" style="color:#c4452a"></p></form></div>${referred(a)}${statementBox()}${kitBox(a)}<div class="aff-box"><h3>Program terms</h3>${terms}</div>`;
 }
 function adminPanel() {
  if (!admin) return '';
  const rows = admin.affiliates.slice().sort((x, y) => (y.earned || 0) - (x.earned || 0) || y.signups - x.signups).map(a => `<tr><td>${E(a.name)}<br><small class="muted">${E(a.email)}</small></td><td>${E(a.payout_email)}</td><td><code>${E(a.code)}</code></td><td>${a.clicks}</td><td>${a.signups}${a.flagged ? ` <span class="aff-tag suspended">${a.flagged} flagged</span>` : ''}</td><td>${a.paying}</td><td>$${(a.earned || 0).toFixed(2)}</td><td>$${(a.owed || 0).toFixed(2)}${(a.owed || 0) >= (a.payout_min || 50) ? ` <button type="button" class="secondary small" data-pay="${E(a.id)}">Mark paid</button>` : ''}</td><td>$${(a.paid || 0).toFixed(2)}</td><td><span class="aff-tag ${E(a.status)}">${E(a.status)}</span></td><td>${a.status !== 'approved' ? `<button type="button" data-aff="${E(a.id)}" data-st="approved">Approve</button> ` : ''}${a.status !== 'suspended' ? `<button type="button" data-aff="${E(a.id)}" data-st="suspended">Suspend</button>` : ''}</td></tr>`).join('');
  const flags = admin.flags.length ? `<p class="muted" style="margin-top:10px"><b>Fraud flags:</b></p><ul>${admin.flags.map(f => `<li>${E(f.flag)} (affiliate code ${E(f.code)}, ${E(f.created.slice(0, 10))})</li>`).join('')}</ul>` : '';
  const top = admin.affiliates.filter(x => x.paying || x.earned).sort((x, y) => (y.earned || 0) - (x.earned || 0)).slice(0, 5).map((x, i) => `<tr><td>${i + 1}</td><td>${E(x.name)}<br><small class="muted">${E(x.email)}</small></td><td>${x.signups}</td><td>${x.paying}</td><td>$${(x.earned || 0).toFixed(2)}</td></tr>`).join('');
  const topBox = `<div class="aff-box" style="max-width:none"><h3>Top referrers <span class="aff-tag">demo</span></h3>${top ? `<table class="aff-tbl"><thead><tr><th>#</th><th>Partner</th><th>Signups</th><th>Paying</th><th>Commission earned</th></tr></thead><tbody>${top}</tbody></table>` : '<p class="muted">No earnings yet. Referred customers appear here after their first (demo) payment.</p>'}</div>`;
  return topBox + `<div class="aff-box" style="max-width:none"><h3>Affiliate partners (admin) <span class="muted" style="font-size:12px;font-weight:400">sorted by earnings, so the top referrers are first. Demo figures.</span></h3>${rows ? `<table class="aff-tbl"><thead><tr><th>Partner</th><th>Payout email</th><th>Code</th><th>Clicks</th><th>Signups</th><th>Paying</th><th>Earned</th><th>Owed</th><th>Paid</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="muted">No affiliates yet.</p>'}${flags}</div>`;
 }
 function draw() { section.innerHTML = mine() + adminPanel(); }
 async function load() {
  if (loading) return; loading = true;
  try { data = await api('affiliate'); if (data.affiliate) stmt = await api('affiliate/statement'); admin = state?.account?.admin ? await api('admin/affiliates') : null; loadedAt = Date.now(); draw(); }
  catch (e) { section.innerHTML = '<p class="muted">Could not load the affiliate page. ' + E(e.message) + '</p>'; }
  finally { loading = false; }
 }
 section.addEventListener('submit', async e => {
  if (e.target.id !== 'aff-apply') return;
  e.preventDefault();
  const err = document.getElementById('aff-err');
  try { data = await api('affiliate/apply', { payout_email: document.getElementById('aff-email').value, agree: document.getElementById('aff-agree').type === 'checkbox' ? document.getElementById('aff-agree').checked : true }); admin = state?.account?.admin ? await api('admin/affiliates') : null; draw(); toast('Saved.'); }
  catch (x) { err.textContent = x.message; }
 });
 section.addEventListener('change', async e => { if (e.target.id !== 'aff-month') return; try { stmt = await api('affiliate/statement?month=' + e.target.value); draw(); } catch (x) { toast(x.message); } });
 section.addEventListener('click', async e => {
  const cp = e.target.closest('[data-copy]'); if (cp) { const t = document.getElementById('aff-pitch-' + cp.dataset.copy); try { await navigator.clipboard.writeText(t.value); } catch (_) { t.select(); document.execCommand('copy'); } toast('Copied.'); return; }
  if (e.target.id === 'aff-copy-code') { const i = document.getElementById('aff-code'); try { await navigator.clipboard.writeText(i.value); } catch (_) { i.select(); document.execCommand('copy'); } toast('Code copied.'); return; }
  if (e.target.id === 'aff-copy') { const i = document.getElementById('aff-url'); try { await navigator.clipboard.writeText(i.value); } catch (_) { i.select(); document.execCommand('copy'); } toast('Link copied.'); return; }
  const pay = e.target.closest('[data-pay]');
  if (pay) { try { const r = await api('admin/affiliates/payout', { id: pay.dataset.pay }); admin = await api('admin/affiliates'); draw(); toast('Marked $' + r.paid.toFixed(2) + ' as paid.'); } catch (x) { toast(x.message); } return; }
  if (e.target.id === 'aff-csv' && stmt) { const csv = ['Customer,Payment,Provider cost,Gross profit,Commission,Status'].concat(stmt.rows.map(r => [r.customer, r.revenue, r.provider_cost, r.gross_profit, r.commission, r.status].join(','))).join('\n'); const l = document.createElement('a'); l.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv); l.download = 'affiliate-statement-' + stmt.month + '.csv'; l.click(); return; }
  const b = e.target.closest('[data-aff]');
  if (b) { try { await api('admin/affiliates/status', { id: b.dataset.aff, status: b.dataset.st }); admin = await api('admin/affiliates'); draw(); } catch (x) { toast(x.message); } }
 });
 setInterval(() => {
  const nav = document.querySelector('nav[aria-label="Workspace"]');
  if (nav && state?.account && !document.getElementById('nav-affiliate')) { const btn = document.createElement('button'); btn.id = 'nav-affiliate'; btn.dataset.view = 'affiliate'; btn.innerHTML = '<b class="ico">%</b><span>Affiliate</span>'; nav.append(btn); }
 }, 1000);
 new MutationObserver(() => { if (!section.hidden) load(); }).observe(section, { attributes: true, attributeFilter: ['hidden'] });
})();

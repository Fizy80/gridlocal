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
  return `<div class="aff-stats"><div><small>Clicks</small><b>${a.clicks}</b></div><div><small>Signups</small><b>${a.signups}</b></div><div><small>Paying</small><b>${a.paying}</b></div><div><small>Pending earnings</small><b>$${a.pending_earnings.toFixed(2)}</b></div></div>`;
 }
 function mine() {
  const a = data && data.affiliate;
  const terms = `<ul><li>25% of gross profit (their payment minus the provider cost of their scans) on each collected payment for 12 months.</li><li>60-day tracking cookie. One commission per customer: the first valid referral wins.</li><li>No self-referrals and no bidding on the Gridlocal brand name in ads.</li><li>Refunds and chargebacks are clawed back.</li><li>Payouts: $50 minimum, monthly, about 30 days after collection, by Interac e-transfer (Canada only).</li></ul>`;
  if (!a) return `<div class="aff-box"><h3>Join the affiliate program</h3>${terms}<form class="aff-form" id="aff-apply"><label for="aff-email">Interac e-transfer email (Canada only)</label><input id="aff-email" type="email" required maxlength="254" placeholder="you@example.ca"><label style="font-weight:400"><input type="checkbox" id="aff-agree"> I agree to the terms above.</label><p><button class="primary" type="submit">Apply</button></p><p class="muted" id="aff-err" style="color:#c4452a"></p></form></div>`;
  return `<div class="aff-box"><h3>Your link <span class="aff-tag ${E(a.status)}">${E(a.status)}</span></h3>${a.status === 'pending' ? '<p class="muted">Your application is waiting for approval. Your link already tracks clicks and signups, and earnings count once you are approved.</p>' : ''}${a.status === 'suspended' ? '<p class="muted">This affiliate account is suspended. Contact support.</p>' : ''}<div class="aff-link"><input readonly id="aff-url" value="${E(a.link)}"><button type="button" id="aff-copy">Copy</button></div>${stats(a)}<p class="muted" style="font-size:12.5px">${E(a.payout_note)} Flagged signups (same email or network as you) are not counted: ${a.flagged}.</p>
  <form class="aff-form" id="aff-apply"><label for="aff-email">E-transfer email (Canada only)</label><input id="aff-email" type="email" required maxlength="254" value="${E(a.payout_email)}"><input type="hidden" id="aff-agree" value="1"> <button type="submit">Update</button><p class="muted" id="aff-err" style="color:#c4452a"></p></form></div><div class="aff-box"><h3>Program terms</h3>${terms}</div>`;
 }
 function adminPanel() {
  if (!admin) return '';
  const rows = admin.affiliates.map(a => `<tr><td>${E(a.name)}<br><small class="muted">${E(a.email)}</small></td><td>${E(a.payout_email)}</td><td><code>${E(a.code)}</code></td><td>${a.clicks}</td><td>${a.signups}${a.flagged ? ` <span class="aff-tag suspended">${a.flagged} flagged</span>` : ''}</td><td><span class="aff-tag ${E(a.status)}">${E(a.status)}</span></td><td>${a.status !== 'approved' ? `<button type="button" data-aff="${E(a.id)}" data-st="approved">Approve</button> ` : ''}${a.status !== 'suspended' ? `<button type="button" data-aff="${E(a.id)}" data-st="suspended">Suspend</button>` : ''}</td></tr>`).join('');
  const flags = admin.flags.length ? `<p class="muted" style="margin-top:10px"><b>Fraud flags:</b></p><ul>${admin.flags.map(f => `<li>${E(f.flag)} (affiliate code ${E(f.code)}, ${E(f.created.slice(0, 10))})</li>`).join('')}</ul>` : '';
  return `<div class="aff-box" style="max-width:none"><h3>Affiliate partners (admin)</h3>${rows ? `<table class="aff-tbl"><thead><tr><th>Partner</th><th>E-transfer email</th><th>Code</th><th>Clicks</th><th>Signups</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="muted">No affiliates yet.</p>'}${flags}</div>`;
 }
 function draw() { section.innerHTML = mine() + adminPanel(); }
 async function load() {
  if (loading) return; loading = true;
  try { data = await api('affiliate'); admin = state?.account?.admin ? await api('admin/affiliates') : null; loadedAt = Date.now(); draw(); }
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
 section.addEventListener('click', async e => {
  if (e.target.id === 'aff-copy') { const i = document.getElementById('aff-url'); try { await navigator.clipboard.writeText(i.value); } catch (_) { i.select(); document.execCommand('copy'); } toast('Link copied.'); return; }
  const b = e.target.closest('[data-aff]');
  if (b) { try { await api('admin/affiliates/status', { id: b.dataset.aff, status: b.dataset.st }); admin = await api('admin/affiliates'); draw(); } catch (x) { toast(x.message); } }
 });
 setInterval(() => {
  const nav = document.querySelector('nav[aria-label="Workspace"]');
  if (nav && state?.account && !document.getElementById('nav-affiliate')) { const btn = document.createElement('button'); btn.id = 'nav-affiliate'; btn.dataset.view = 'affiliate'; btn.innerHTML = '<b class="ico">%</b><span>Affiliate</span>'; nav.append(btn); }
 }, 1000);
 new MutationObserver(() => { if (!section.hidden) load(); }).observe(section, { attributes: true, attributeFilter: ['hidden'] });
})();

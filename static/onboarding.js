// New accounts: a clear Free-plan banner (and a way to finish a plan they picked), and a first-run guide when they have no business yet.
(() => {
 const $ = id => document.getElementById(id);
 const E = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
 function banner() {
  const host = document.querySelector('#shell .content'); if (!host) return;
  let el = $('gl-banner');
  const s = typeof state === 'undefined' ? null : state;
  const show = s && s.account && !s.account.admin && s.account.plan === 'free';
  if (!show) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'gl-banner'; el.className = 'gl-banner'; host.prepend(el); el.addEventListener('click', onClick); }
  const f = s.free || { credits: 300, locations: 1 }, pend = s.pending_plan, p = pend && s.plans[pend.plan];
  const html = p
   ? `<span>You chose <strong>${E(p.name)} (${E(pend.interval)})</strong> but payment is not finished, so you are on the Free plan for now (${f.credits.toLocaleString()} credits a month, ${f.locations} location).</span><button type="button" data-ob="finish">Finish checkout</button><button type="button" data-view="billing">See plans</button>`
   : `<span>You are on the <strong>Free</strong> plan: ${f.credits.toLocaleString()} credits a month, ${f.locations} location.</span><button type="button" data-view="billing">Compare plans</button>`;
  if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; }
 }
 async function onClick(e) {
  const b = e.target.closest('button[data-ob="finish"]'); if (!b) return;
  const pend = state.pending_plan;
  if (!(state.stripe && state.stripe.enabled)) { view('billing'); return; }
  try { const r = await api('checkout', { kind: 'plan', plan: pend.plan, interval: pend.interval }); location.href = r.url; } catch (err) { toast(err.message); }
 }
 function firstRun() {
  const s = typeof state === 'undefined' ? null : state, view = $('overview-view'); if (!view) return;
  let el = $('gl-first');
  const show = s && s.account && s.businesses && s.businesses.length === 0;
  if (!show) { if (el) el.remove(); return; }
  if (!el) {
   el = document.createElement('section'); el.id = 'gl-first'; el.className = 'gl-first'; view.prepend(el);
   el.innerHTML = `<span class="eyebrow">Welcome</span><h2 style="font-family:var(--display);font-weight:400;text-transform:uppercase;font-size:32px;margin:8px 0">Let's run your first scan</h2>
    <ol><li><strong>Add your business.</strong> Search for it by name and we fill in the address.</li><li><strong>Pick a keyword</strong> your customers search, such as “plumber near me”.</li><li><strong>Run the scan</strong> and read the heatmap to see where you rank, street by street.</li></ol>
    <button type="button" class="primary" data-ob="add">＋ Add your business</button>`;
   el.addEventListener('click', e => { if (e.target.closest('[data-ob="add"]')) { const b = $('add-business'); if (b) b.click(); } });
  }
 }

 // Email confirmation (only when email sending is configured): real scans stay locked until the link is clicked.
 function verifyBar() {
  const host = document.querySelector('#shell .content'); if (!host) return;
  let el = $('gl-verify');
  const s = typeof state === 'undefined' ? null : state;
  const show = s && s.account && !s.account.admin && s.email && s.email.enabled && !s.email.verified;
  if (!show) { if (el) el.remove(); return; }
  if (!el) {
   el = document.createElement('div'); el.id = 'gl-verify'; el.className = 'gl-banner'; host.prepend(el);
   el.innerHTML = `<span>Confirm your email address (<strong>${E(s.email.address)}</strong>) to unlock real scans. We sent you a link.</span><button type="button" data-ob="resend">Resend email</button>`;
   el.addEventListener('click', async e => {
    if (!e.target.closest('[data-ob="resend"]')) return;
    try { const r = await api('resend-verification', {}); toast(r.message); } catch (err) { toast(err.message); }
   });
  }
 }
 if (/[?&]verified=1/.test(location.search)) { history.replaceState(null, '', location.pathname); setTimeout(() => toast('Email confirmed. Thank you!'), 1500); }
 if (/[?&]verified=0/.test(location.search)) { history.replaceState(null, '', location.pathname); setTimeout(() => toast('That confirmation link is invalid or has expired. Sign in and use Resend email.'), 1500); }
 setInterval(() => { try { banner(); firstRun(); verifyBar(); } catch (_) {} }, 1000);
})();

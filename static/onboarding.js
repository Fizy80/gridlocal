// New accounts: a clear Free-plan banner (and a way to finish a plan they picked), and a first-run guide when they have no business yet.
(() => {
 const $ = id => document.getElementById(id);
 const E = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
 function banner() {
  const host = document.querySelector('#shell .content'); if (!host) return;
  let el = $('gl-banner');
  const s = typeof state === 'undefined' ? null : state;
  const show = s && s.account && !s.account.admin && s.account.plan === 'demo';
  if (!show) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'gl-banner'; el.className = 'gl-banner'; host.prepend(el); }
  const html = `<span>You are exploring with <strong>sample data</strong>. Choose a plan to scan your own business.</span><button type="button" data-view="billing">See plans</button>`;
  if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; }
 }
 // Accounts with no plan cannot use the app yet: they see the plan picker until a payment completes.
 let gateInt = 'monthly', waits = 0;
 function gate() {
  const s = typeof state === 'undefined' ? null : state;
  let el = $('gl-gate');
  const show = s && s.account && !s.account.admin && s.account.plan === 'none';
  if (!show) { if (el) el.remove(); sessionStorage.removeItem('gl_wait'); waits = 0; return; }
  const pend = s.pending_plan, waiting = !!sessionStorage.getItem('gl_wait');
  const money = n => '$' + Number(n).toFixed(2), annual = gateInt === 'annual', rate = (s.credit_rates && s.credit_rates.google_maps) || 2;
  const html = `<div class="gate-wrap"><div class="gate-top"><a class="brand" href="/"><span class="logo">◉</span><span>gridlocal<span class="brand-dot">.</span></span></a><button type="button" class="secondary" data-gate="logout">Sign out</button></div>
   <span class="eyebrow">Almost there</span><h2 style="font-family:var(--display);font-weight:400;text-transform:uppercase;font-size:40px;margin:8px 0 6px">Choose your plan</h2>
   <p class="muted" style="margin:0 0 16px">${waiting ? '<strong>Payment received.</strong> Setting up your plan, this takes a few seconds…' : pend && s.plans[pend.plan] ? `You chose <strong>${E(s.plans[pend.plan].name)} (${E(pend.interval)})</strong> but payment is not finished. Finish it below, or pick another plan.` : 'Pick a plan to unlock your workspace. You pay securely with Stripe. All prices in USD.'}</p>
   <div class="lp-toggle" style="margin-bottom:18px"><button type="button" data-gate-int="monthly" class="${annual ? '' : 'on'}">Monthly</button><button type="button" data-gate-int="annual" class="${annual ? 'on' : ''}">Annual · save 20%</button></div>
   <div class="gate-plans">${Object.entries(s.plans).map(([id, p]) => `<div class="lp-card"><h3>${E(p.name)}</h3><div class="price" style="font-family:var(--display);font-size:40px;line-height:1">${money(annual ? p.annual_monthly : p.price)}<small style="font-family:Inter,sans-serif;font-size:12px;color:var(--muted)"> USD / month</small></div>
    <p class="lp-fine">${annual ? 'Billed ' + money(p.annual_price) + ' a year' : 'or ' + money(p.annual_monthly) + '/mo billed yearly'}</p>
    <ul class="lp-list"><li>${p.credits.toLocaleString()} scan credits every month</li><li>About ${Math.floor(p.credits / (49 * rate)).toLocaleString()} full 7 × 7 map scans</li><li>${p.locations} business location${p.locations > 1 ? 's' : ''}</li><li>Heatmaps, insights, history, CSV export</li></ul>
    <button type="button" class="${id === 'growth' ? 'primary' : 'secondary'} full" data-gate-plan="${id}" ${waiting ? 'disabled' : ''}>Subscribe to ${E(p.name)}</button></div>`).join('')}</div></div>`;
  if (!el) {
   el = document.createElement('div'); el.id = 'gl-gate'; document.body.append(el);
   el.addEventListener('click', async e => {
    const i = e.target.closest('[data-gate-int]'); if (i) { gateInt = i.dataset.gateInt; el.dataset.html = ''; return gate(); }
    if (e.target.closest('[data-gate="logout"]')) { try { await api('logout', {}); showAuth(); } catch (err) { toast(err.message); } return; }
    const b = e.target.closest('[data-gate-plan]'); if (!b) return;
    b.disabled = true;
    try {
     if (state.stripe && state.stripe.enabled) { sessionStorage.setItem('gl_wait', '1'); const r = await api('checkout', { kind: 'plan', plan: b.dataset.gatePlan, interval: gateInt }); location.href = r.url; }
     else { await api('demo-plan', { plan: b.dataset.gatePlan, interval: gateInt }); await refresh(); }
    } catch (err) { sessionStorage.removeItem('gl_wait'); toast(err.message); b.disabled = false; }
   });
  }
  if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; }
 }
 // After paying, the plan arrives by webhook a few seconds later: keep checking.
 setInterval(async () => {
  if (!sessionStorage.getItem('gl_wait') || !$('gl-gate')) return;
  if (++waits > 25) { sessionStorage.removeItem('gl_wait'); waits = 0; return; }
  try { await refresh(); } catch (_) {}
 }, 3000);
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
 setInterval(() => { try { banner(); gate(); firstRun(); verifyBar(); } catch (_) {} }, 1000);
})();

// The Plans page feature lines come from the server's plan matrix (the same one Admin and View as use), so plans are defined in one place.
(() => {
 let matrix = null, busy = false, chosen = null;
 const money = n => '$' + Number(n).toFixed(2);
 const current = () => (state.billing && state.billing.interval) || 'monthly';
 const pick = () => chosen || current();
 // Demo plan switches carry the chosen billing interval.
 const baseApi = window.api;
 window.api = function (path, body) { if (path === 'demo-plan' && body && !body.interval) body = { ...body, interval: pick() }; return baseApi.call(this, path, body); };
 const SKIP = ['Monthly price (USD)', 'Annual price (USD)', 'Platforms', 'Credit packs and auto-refill', 'Affiliate program'];
 const fmt = (label, v) => label === 'Monthly credits' ? `${v} scan credits / month` : label === 'Tracked locations' ? `Up to ${v} business locations` : label === 'Map scan points' ? `Map scans: up to ${v}` : label === 'AI scan points' ? `AI scans: up to ${v}` : label + (v === 'Yes' ? '' : ': ' + v);
 async function apply() {
  const host = document.getElementById('plans');
  if (!host || busy || !host.children.length) return;
  if (!matrix) { try { matrix = await api('plan-matrix'); } catch (_) { return; } }
  busy = true;
  let bar = document.getElementById('billing-toggle');
  if (!bar) {
   bar = document.createElement('div'); bar.id = 'billing-toggle'; bar.style.cssText = 'display:flex;gap:8px;align-items:center;margin:0 0 16px;flex-wrap:wrap';
   host.before(bar);
   bar.addEventListener('click', e => { const b = e.target.closest('button[data-interval]'); if (!b) return; chosen = b.dataset.interval; apply(); });
  }
  const barHtml = `<span class="muted" style="font-size:13px">Billing</span>` + ['monthly', 'annual'].map(i => `<button type="button" class="${pick() === i ? 'primary' : 'secondary'} small" data-interval="${i}">${i === 'monthly' ? 'Monthly' : 'Annual · Save 20%'}</button>`).join('') + `<span class="muted" style="font-size:12px">Demo only: no payment is taken. Credits arrive monthly on either option.</span>`;
  if (bar.dataset.html !== barHtml) { bar.dataset.html = barHtml; bar.innerHTML = barHtml; }
  const ids = Object.keys(state.plans);
  host.querySelectorAll('article.plan-card').forEach((card, i) => {
   const id = ids[i]; const key = [id, state.account.plan, pick(), current(), state.live_ready].join('|'); if (!id || card.dataset.live === key) return;
   const lines = matrix.rows.filter(r => !SKIP.includes(r.label)).map(r => `<p>${esc(fmt(r.label, r.values[id]))}</p>`).join('');
   const btn = card.querySelector('button[data-plan]'), price = card.querySelector('.price');
   if (!btn || !price) return;
   card.querySelectorAll('p:not(.tiny)').forEach(p => { if (!p.closest('button') && p.compareDocumentPosition(btn) & Node.DOCUMENT_POSITION_FOLLOWING && price.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING) p.remove(); });
   price.insertAdjacentHTML('afterend', lines);
   const pl = state.plans[id];
   if (pick() === 'annual' && pl.annual_price) {
    price.innerHTML = `${money(pl.annual_monthly)}<small> USD / month</small>`;
    price.insertAdjacentHTML('afterend', `<p><strong>Billed ${money(pl.annual_price)} USD a year</strong> <span class="adm-tag ok" style="background:#e6f4ea;color:#1e8e3e;padding:2px 8px;border-radius:99px;font-size:12px">Save 20%</span></p><p style="color:#1e8e3e;font-weight:600">Save ${money(pl.annual_saving)} USD a year</p>`);
   } else if (pl.annual_price) {
    price.insertAdjacentHTML('afterend', `<p class="muted" style="font-size:12.5px">or ${money(pl.annual_monthly)} USD/mo billed yearly (save ${money(pl.annual_saving)})</p>`);
   }
   const here = state.account.plan === id;
   if (!state.live_ready) {
    if (here && pick() !== current()) { btn.disabled = false; btn.className = 'primary full'; btn.textContent = pick() === 'annual' ? 'Switch to annual (demo)' : 'Switch to monthly (demo)'; }
    else if (!here) btn.textContent = `Try ${pl.name} ${pick() === 'annual' ? 'annual ' : ''}in demo`;
   }
   card.dataset.live = key;
  });
  busy = false;
 }
 new MutationObserver(() => apply()).observe(document.getElementById('plans'), { childList: true });
 setInterval(apply, 1500);
 apply();
})();

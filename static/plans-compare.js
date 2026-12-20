// "vs Local Falcon" comparison under the plan cards on the Plans tab.
// Local Falcon figures are typed in by hand from localfalcon.com/pricing, so they carry the date they were checked.
(() => {
 const CHECKED = 'Dec 19, 2026';
 const LF = { starter: { name: 'Starter', price: 24.99, credits: 7500, annual: 299.88 }, growth: { name: 'Basic', price: 49.99, credits: 15150, annual: 599.88 }, agency: { name: 'Pro', price: 99.99, credits: 31250, annual: 1199.88 } };
 const money = n => '$' + n.toFixed(2);
 const num = n => n.toLocaleString();
 const box = document.createElement('section');
 box.id = 'lf-compare';
 box.style.cssText = 'margin-top:28px';
 box.hidden = true;
 const plans = document.getElementById('plans');
 if (!plans) return;
 plans.after(box);

 function render() {
  // Keep the comparison right under the plan cards, above the credit packs and auto-refill.
  const packs = document.getElementById('credit-packs');
  if (packs && packs.previousElementSibling !== box) packs.before(box);
  const p = state?.plans;
  if (!p) return;
  const rows = Object.entries(LF).filter(([id]) => p[id] && p[id].price).map(([id, lf]) => {
   const g = p[id], save = lf.price - g.price, pct = Math.round(100 * save / lf.price);
   const gCpd = Math.round(g.credits / rateFor('google_maps') / g.price), lCpd = Math.round(lf.credits / lf.price);
   return `<tr><th scope="row">${esc(g.name)} <small class="muted">vs Local Falcon ${esc(lf.name)}</small></th>
    <td><strong>${money(g.price)}</strong>/mo</td><td>${money(lf.price)}/mo</td><td class="lf-save">Save ${money(save)}/mo (${pct}%)</td>
    <td>${num(g.credits)}</td><td>${num(lf.credits)}</td><td><strong>${num(gCpd)}</strong> vs ${num(lCpd)}</td></tr>`;
  }).join('');
  const arows = Object.entries(LF).filter(([id]) => p[id] && p[id].annual_price).map(([id, lf]) => {
   const g = p[id], save = lf.annual - g.annual_price, pct = Math.round(100 * save / lf.annual);
   return `<tr><th scope="row">${esc(g.name)} <small class="muted">vs Local Falcon ${esc(lf.name)}</small></th><td><strong>${money(g.annual_price)}</strong>/yr</td><td>${money(lf.annual)}/yr</td><td class="lf-save">Save ${money(save)}/yr (${pct}%)</td></tr>`;
  }).join('');
  const html = `<h2 style="margin:0 0 6px">How Gridlocal compares with Local Falcon</h2>
   <p class="muted" style="font-size:12.5px;margin:0 0 12px">Monthly plans, side by side. All prices in US dollars (USD). Local Falcon prices checked on ${CHECKED} at localfalcon.com/pricing and may have changed since. Local Falcon shows a $ sign without naming a currency, so we treat its prices as USD.</p>
   <div style="overflow-x:auto"><table class="lf-table" style="width:100%;border-collapse:collapse;font-size:13.5px">
   <thead><tr><th></th><th>Gridlocal (USD)</th><th>Local Falcon (USD)</th><th>Your saving</th><th>Gridlocal credits</th><th>Local Falcon credits</th><th>Google Maps points per $</th></tr></thead>
   <tbody>${rows}</tbody></table></div>
   <p class="muted" style="font-size:12px;margin:10px 0 0">Gridlocal gives you more credits, and each one is worth less: a map point costs ${rateFor('google_maps')} credits here and 1 at Local Falcon (we assume 1 credit per point there). The last column is the fair comparison: how many Google Maps grid points each dollar buys. AI points cost ${rateFor('ai_mode')} credits here.</p>
   <h3 style="margin:22px 0 6px">Annual plans</h3>
   <p class="muted" style="font-size:12.5px;margin:0 0 12px">Local Falcon annual prices checked on ${CHECKED}. Gridlocal annual is 20% off our monthly price, with the same credits every month.</p>
   <div style="overflow-x:auto"><table class="lf-table" style="width:100%;border-collapse:collapse;font-size:13.5px"><thead><tr><th></th><th>Gridlocal annual (USD)</th><th>Local Falcon annual (USD)</th><th>Your saving</th></tr></thead><tbody>${arows}</tbody></table></div>`;
  if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html; }
  box.hidden = false;
  box.querySelectorAll('th,td').forEach(c => { c.style.cssText += ';text-align:left;padding:9px 12px;border-bottom:1px solid rgba(13,14,15,.1)'; });
  box.querySelectorAll('.lf-save').forEach(c => { c.style.color = '#1e8e3e'; c.style.fontWeight = '700'; });
 }
 setInterval(render, 1000);
 render();
})();

// Admin only: credits bought, pack revenue and provider cost per customer, on the Plans tab.
(() => {
 const plans = document.getElementById('plans');
 if (!plans) return;
 const box = document.createElement('section');
 box.id = 'admin-customers';
 box.style.cssText = 'margin-top:32px';
 box.hidden = true;
 (document.getElementById('lf-compare') || plans).after(box);
 const money = n => '$' + Number(n || 0).toFixed(2);
 let loadedAt = 0, loading = false;

 function row(c) {
  const margin = c.plan_price + c.pack_revenue - c.provider_cost;
  const last = c.last_scan ? new Date(c.last_scan).toLocaleDateString() : '—';
  return `<tr><td>${esc(c.name)}<br><small class="muted">${esc(c.email)}${c.admin ? ' · admin' : ''}</small></td><td>${esc(c.plan)} (${money(c.plan_price)})</td>
   <td>${c.packs}</td><td>${c.credits_bought.toLocaleString()}</td><td>${money(c.pack_revenue)}</td><td>${c.auto_refill ? 'On' : 'Off'}</td>
   <td>${c.scans}</td><td>${c.credits_used.toLocaleString()}</td><td>${money(c.provider_cost)}</td><td><strong>${money(margin)}</strong></td><td>${last}</td></tr>`;
 }

 function draw(d) {
  const t = d.totals;
  box.innerHTML = `<h2 style="margin:0 0 6px">Customers: credits bought and pack revenue</h2>
   <p class="muted" style="font-size:12.5px;margin:0 0 12px">${t.customers} accounts · ${t.packs} packs sold · ${money(t.pack_revenue)} pack revenue · ${money(t.provider_cost)} provider cost on live scans</p>
   <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px"><thead><tr><th>Customer</th><th>Plan (monthly)</th><th>Packs</th><th>Credits bought</th><th>Pack revenue</th><th>Auto-refill</th><th>Scans</th><th>Credits used</th><th>Provider cost</th><th>Monthly margin*</th><th>Last scan</th></tr></thead>
   <tbody>${d.customers.map(row).join('')}</tbody></table></div>
   <p class="muted" style="font-size:12px;margin:10px 0 0">${esc(d.note)} *Margin = plan price + pack revenue − provider cost, not yet split by month.</p>`;
  box.querySelectorAll('th,td').forEach(c => { c.style.cssText += ';text-align:left;padding:8px 10px;border-bottom:1px solid rgba(13,14,15,.1);vertical-align:top'; });
  box.hidden = false;
 }

 async function load() {
  if (loading || !state?.account?.admin) return;
  loading = true;
  try { draw(await api('admin/customers')); loadedAt = Date.now(); } catch (e) { box.hidden = true; } finally { loading = false; }
 }

 // Only fetch while the Plans tab is showing, and at most every 30 seconds.
 setInterval(() => {
  const view = document.getElementById('billing-view');
  if (!state?.account?.admin || !view || view.hidden) return;
  if (Date.now() - loadedAt > 30000) load();
 }, 1000);
})();

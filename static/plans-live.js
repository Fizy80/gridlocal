// The Plans page feature lines come from the server's plan matrix (the same one Admin and View as use), so plans are defined in one place.
(() => {
 let matrix = null, busy = false;
 const SKIP = ['Monthly price', 'Platforms', 'Credit packs and auto-refill', 'Affiliate program'];
 const fmt = (label, v) => label === 'Monthly credits' ? `${v} scan credits / month` : label === 'Tracked locations' ? `Up to ${v} business locations` : label === 'Map scan points' ? `Map scans: ${v.replace(/^[\d,]+ \(x/, '').replace(')', '').replace('credit per point', 'credit per point')}` : label === 'AI scan points' ? `AI scans: up to ${v.replace(' (x', ' points (').replace(' credits per point)', ' credits per point)')}` : label + (v === 'Yes' ? '' : ': ' + v);
 async function apply() {
  const host = document.getElementById('plans');
  if (!host || busy || !host.children.length) return;
  if (!matrix) { try { matrix = await api('plan-matrix'); } catch (_) { return; } }
  busy = true;
  const ids = Object.keys(state.plans);
  host.querySelectorAll('article.plan-card').forEach((card, i) => {
   const id = ids[i]; if (!id || card.dataset.live === id + state.account.plan) return;
   const lines = matrix.rows.filter(r => !SKIP.includes(r.label)).map(r => `<p>${esc(fmt(r.label, r.values[id]))}</p>`).join('');
   const btn = card.querySelector('button[data-plan]'), price = card.querySelector('.price');
   if (!btn || !price) return;
   card.querySelectorAll('p:not(.tiny)').forEach(p => { if (!p.closest('button') && p.compareDocumentPosition(btn) & Node.DOCUMENT_POSITION_FOLLOWING && price.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING) p.remove(); });
   price.insertAdjacentHTML('afterend', lines);
   card.dataset.live = id + state.account.plan;
  });
  busy = false;
 }
 new MutationObserver(() => apply()).observe(document.getElementById('plans'), { childList: true });
})();

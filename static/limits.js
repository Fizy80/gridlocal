// Customer-facing notices: (1) a provider is down or out of searches, (2) the account is close to its monthly live-scan usage limit.
(() => {
 let platforms = {}, isAdmin = false, usage = null, lastFetch = 0;
 const hold = document.createElement('div');
 hold.id = 'limit-notices';
 hold.style.cssText = 'display:grid;gap:8px;margin:0 0 12px';
 const form = document.getElementById('scan-form');
 if (!form) return;
 form.parentNode.insertBefore(hold, form);

 const box = (bg, border, ...nodes) => { const d = document.createElement('div'); d.style.cssText = `padding:10px 14px;border:1px solid ${border};background:${bg};border-radius:8px;display:flex;gap:10px;align-items:center;flex-wrap:wrap`; d.append(...nodes); return d; };
 const text = s => { const sp = document.createElement('span'); sp.textContent = s; return sp; };

 function render() {
  hold.replaceChildren();
  const downList = Object.values(platforms).filter(p => p.down);
  if (downList.length) {
   const names = downList.map(p => p.name).join(' and ');
   hold.append(box('#fdecea', '#c4452a', text('⚠ ' + names + (downList.length === 1 ? ' is' : ' are') + ' temporarily unavailable. New scans on ' + (downList.length === 1 ? 'it are' : 'them are') + ' paused and nothing is charged. Other platforms work as usual.' + (isAdmin ? ' (As the owner you can still run a scan to test it.)' : ''))));
  }
  if (usage && usage.applies && usage.near) {
   const label = usage.at_limit ? 'You have reached your monthly live-scan usage limit.' : 'You have used ' + usage.pct + '% of your monthly live-scan usage limit.';
   const note = text(label + ' Buy a credit pack to raise it and keep scanning.');
   const packs = (state?.credit_packs || []).slice(0, 3).map(k => { const b = document.createElement('button'); b.type = 'button'; b.className = 'secondary small'; b.dataset.buy = k.id; b.textContent = k.credits.toLocaleString() + ' credits · $' + k.price.toFixed(2); return b; });
   hold.append(box(usage.at_limit ? '#fdecea' : '#fff8e1', usage.at_limit ? '#c4452a' : '#f2c94c', note, ...packs));
  }
 }
 async function poll() {
  if (typeof state === 'undefined' || !state?.account) return;
  lastFetch = Date.now();
  try { const r = await api('platform-status'); platforms = r.platforms || {}; isAdmin = !!r.admin; } catch (e) { /* keep the last answer */ }
  try { usage = await api('usage-limit'); } catch (e) { usage = null; }
  render();
 }
 hold.addEventListener('click', e => { if (e.target.closest('[data-buy]')) setTimeout(poll, 1500); });
 setInterval(() => { if (Date.now() - lastFetch > 60000) poll(); }, 2000);
})();

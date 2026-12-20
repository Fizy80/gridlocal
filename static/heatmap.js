// History tab: a small heatmap thumbnail in each row so results show at a glance.
(() => {
 const body = document.getElementById('history-body');
 if (!body) return;
 const css = document.createElement('style');
 css.textContent = `.hm-thumb{display:grid;gap:1px;background:rgba(13,14,15,.12);padding:1px;border-radius:5px;width:max-content;cursor:pointer}.hm-thumb i{display:block}
 .hm-g{background:#36b982}.hm-l{background:#9dbb4d}.hm-y{background:#eec04a}.hm-o{background:#ff7a1a}.hm-r{background:#e0524a}.hm-x{background:#8d9695}.hm-none{color:var(--muted);font-size:12px}`;
 document.head.append(css);
 const names = { g: 'top 3', l: '4-7', y: '8-10', o: '11-20', r: 'not found or 21+', x: 'no result' };
 function thumb(s) {
  if (!s || !s.heat) return '<span class="hm-none">n/a</span>';
  const n = Math.round(Math.sqrt(s.heat.length)), cell = Math.max(4, Math.min(9, Math.floor(60 / n)));
  return `<div class="hm-thumb" role="img" aria-label="Rank heatmap, ${n} by ${n}" title="Open this scan" style="grid-template-columns:repeat(${n},${cell}px)">${[...s.heat].map(ch => `<i class="hm-${ch}" style="width:${cell}px;height:${cell}px" title="${names[ch] || ''}"></i>`).join('')}</div>`;
 }
 let busy = false;
 function enhance() {
  if (busy) return; busy = true;
  try {
   const head = body.closest('table').querySelector('thead tr');
   if (!head.querySelector('.hm-col') && body.querySelector('[data-scan]')) head.querySelector('th').insertAdjacentHTML('afterend', '<th class="hm-col">Heatmap</th>');
   body.querySelectorAll('tr').forEach(tr => {
    const open = tr.querySelector('[data-scan]');
    if (!open) { const td = tr.querySelector('td[colspan]'); if (td) td.colSpan = 10; return; }
    if (tr.querySelector('.hm-cell')) return;
    const s = (state.scans || []).find(x => x.id === open.dataset.scan);
    tr.querySelector('td').insertAdjacentHTML('afterend', `<td class="hm-cell" data-open="${esc(open.dataset.scan)}">${thumb(s)}</td>`);
   });
  } finally { busy = false; }
 }
 body.addEventListener('click', e => { const c = e.target.closest('.hm-cell'); if (c && c.querySelector('.hm-thumb')) c.closest('tr').querySelector('button[data-scan]')?.click(); });
 new MutationObserver(enhance).observe(body, { childList: true });
 if (body.querySelector('[data-scan]')) enhance();
})();

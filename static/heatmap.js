// History tab: a small heatmap thumbnail in each row so results show at a glance.
(() => {
 const body = document.getElementById('history-body');
 if (!body) return;
 const css = document.createElement('style');
 css.textContent = `.hm-thumb{display:grid;gap:1px;background:rgba(13,14,15,.12);padding:1px;border-radius:5px;width:max-content;cursor:pointer}.hm-thumb i{display:block}
 .hm-g{background:#36b982}.hm-y{background:#eec04a}.hm-r{background:#e0524a}.hm-x{background:#8d9695}.hm-filters{display:flex;gap:10px;flex-wrap:wrap;margin:0 0 12px}.hm-filters select{padding:8px 34px 8px 12px;width:auto;min-width:210px;flex:0 0 auto}.hm-filters{margin:14px 0 12px}.hm-none{color:var(--muted);font-size:12px}`;
 document.head.append(css);
 const band = r => r < 0 ? 'x' : r >= 1 && r <= 3 ? 'g' : r >= 4 && r <= 10 ? 'y' : 'r';
 const tip = r => r < 0 ? 'No result' : r === 0 ? 'Not found' : 'Rank ' + r;
 function thumb(s) {
  if (!s || !s.ranks) return '<span class="hm-none">n/a</span>';
  const n = Math.round(Math.sqrt(s.ranks.length)), cell = Math.max(4, Math.min(9, Math.floor(60 / n)));
  return `<div class="hm-thumb" role="img" aria-label="Rank heatmap, ${n} by ${n}. Green 1 to 3, amber 4 to 10, red 11 or more" title="Open this scan on the map" style="grid-template-columns:repeat(${n},${cell}px)">${s.ranks.map(r => `<i class="hm-${band(r)}" style="width:${cell}px;height:${cell}px" title="${tip(r)}"></i>`).join('')}</div>`;
 }
 let busy = false, fBiz = '', fAvg = '';
 function applyFilter() {
  body.querySelectorAll('tr').forEach(tr => {
   const open = tr.querySelector('[data-scan]'); if (!open) return;
   const sc = (state.scans || []).find(x => x.id === open.dataset.scan); if (!sc) return;
   const avg = sc.metrics && sc.metrics.average;
   const okBiz = !fBiz || sc.business_name === fBiz;
   const okAvg = !fAvg || (avg != null && (fAvg === 'top' ? avg <= 3 : fAvg === 'mid' ? avg > 3 && avg <= 10 : avg > 10));
   tr.hidden = !(okBiz && okAvg);
  });
 }
 function filterBar() {
  const tbl = body.closest('table'); let bar = document.getElementById('hm-filters');
  const biz = [...new Set((state.scans || []).map(x => x.business_name))].sort();
  if (!bar) { bar = document.createElement('div'); bar.id = 'hm-filters'; bar.className = 'hm-filters'; (tbl.closest('div') || tbl).before(bar); bar.addEventListener('change', e => { if (e.target.id === 'hm-biz') fBiz = e.target.value; if (e.target.id === 'hm-avg') fAvg = e.target.value; applyFilter(); }); }
  bar.innerHTML = `<select id="hm-biz" aria-label="Filter by business"><option value="">All businesses</option>${biz.map(b => `<option ${b === fBiz ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select><select id="hm-avg" aria-label="Filter by average rank"><option value="">Any average rank</option><option value="top" ${fAvg === 'top' ? 'selected' : ''}>Average 1 to 3</option><option value="mid" ${fAvg === 'mid' ? 'selected' : ''}>Average 4 to 10</option><option value="low" ${fAvg === 'low' ? 'selected' : ''}>Average 11 or worse</option></select>`;
 }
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
   filterBar(); applyFilter();
  } finally { busy = false; }
 }
 body.addEventListener('click', e => { const c = e.target.closest('.hm-cell'); if (c && c.querySelector('.hm-thumb')) c.closest('tr').querySelector('button[data-scan]')?.click(); });
 new MutationObserver(enhance).observe(body, { childList: true });
 if (body.querySelector('[data-scan]')) enhance();
})();

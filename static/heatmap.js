// History tab: a small heatmap thumbnail in each row so results show at a glance.
(() => {
 const body = document.getElementById('history-body');
 if (!body) return;
 const css = document.createElement('style');
 css.textContent = `.hm-thumb{display:grid;gap:1px;background:rgba(13,14,15,.12);padding:1px;border-radius:5px;width:max-content;cursor:pointer}.hm-thumb i{display:block}
 .hm-g{background:#36b982}.hm-y{background:#eec04a}.hm-r{background:#e0524a}.hm-x{background:#8d9695}.hm-filters{display:flex;gap:10px;flex-wrap:wrap;margin:0 0 12px}.hm-filters select{padding:8px 34px 8px 12px;width:auto;min-width:210px;flex:0 0 auto}.hm-filters{margin:14px 0 12px}.hm-none{color:var(--muted);font-size:12px}.hm-wrap{display:flex;align-items:center;gap:8px}.hm-trend{font-weight:800;font-size:15px}.hm-trend.up{color:#1e8e3e}.hm-trend.down{color:#c4452a}.hm-trend.same{color:var(--muted)}.hm-cmp{display:block;font-size:11px;color:var(--muted);margin-top:4px}.hm-cmp input{width:auto;margin-right:4px}
 .hm-modal{position:fixed;inset:0;background:rgba(13,14,15,.55);z-index:9998;display:grid;place-items:center;padding:20px}.hm-dlg{background:#fff;border-radius:18px;padding:22px 24px;max-width:900px;width:100%;max-height:90vh;overflow:auto}.hm-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:18px;margin:14px 0}.hm-cols h4{margin:0 0 6px;font-size:13px}.hm-big .hm-thumb{cursor:default}.hm-d-up{background:#36b982}.hm-d-down{background:#e0524a}.hm-d-same{background:#d9dedd}.hm-d-x{background:#8d9695}.hm-sum{font-size:13.5px;margin:6px 0}`;
 document.head.append(css);
 const band = r => r < 0 ? 'x' : r >= 1 && r <= 3 ? 'g' : r >= 4 && r <= 10 ? 'y' : 'r';
 const tip = r => r < 0 ? 'No result' : r === 0 ? 'Not found' : 'Rank ' + r;
 function thumb(s, px) {
  if (!s || !s.ranks) return '<span class="hm-none">n/a</span>';
  const n = Math.round(Math.sqrt(s.ranks.length)), cell = Math.max(4, Math.min(px ? 30 : 9, Math.floor((px || 60) / n)));
  return `<div class="hm-thumb" role="img" aria-label="Rank heatmap, ${n} by ${n}. Green 1 to 3, amber 4 to 10, red 11 or more" title="Open this scan on the map" style="grid-template-columns:repeat(${n},${cell}px)">${s.ranks.map(r => `<i class="hm-${band(r)}" style="width:${cell}px;height:${cell}px" title="${tip(r)}"></i>`).join('')}</div>`;
 }
 function prevOf(s) {
  const all = state.scans || [];
  return all.filter(x => x.id !== s.id && x.business_id === s.business_id && x.keyword === s.keyword && (x.platform || 'google_maps') === (s.platform || 'google_maps') && x.size === s.size && x.created < s.created && x.metrics && x.metrics.average != null).sort((a, b) => b.created.localeCompare(a.created))[0];
 }
 function trend(s) {
  const p = prevOf(s), a = s.metrics && s.metrics.average;
  if (!p || a == null) return '';
  const d = a - p.metrics.average;
  const t = `Average rank ${a} now vs ${p.metrics.average} on ${new Date(p.created).toLocaleDateString()}`;
  return Math.abs(d) < 0.3 ? `<span class="hm-trend same" title="${esc(t)} (no real change)">–</span>` : d < 0 ? `<span class="hm-trend up" title="${esc(t)} (better)">▲</span>` : `<span class="hm-trend down" title="${esc(t)} (worse)">▼</span>`;
 }
 const sel = new Set();
 function cmpButton() {
  let b = document.getElementById('hm-compare');
  const bar = document.getElementById('hm-filters'); if (!bar) return;
  if (!b) { b = document.createElement('button'); b.id = 'hm-compare'; b.type = 'button'; b.className = 'secondary'; bar.append(b); b.onclick = openCompare; }
  b.disabled = sel.size !== 2; b.textContent = sel.size === 2 ? 'Compare the 2 selected scans' : `Compare scans (tick ${2 - sel.size} more)`;
 }
 const eff = r => r === 0 ? 21 : r;
 function openCompare() {
  const [a, b] = [...sel].map(id => state.scans.find(x => x.id === id)).filter(Boolean).sort((x, y) => x.created.localeCompare(y.created));
  if (!a || !b) return;
  let body;
  if (!a.ranks || !b.ranks || a.ranks.length !== b.ranks.length) body = '<p>These two scans use different grid sizes or platforms, so they cannot be compared point by point. Pick two scans with the same grid size.</p>';
  else {
   const n = Math.round(Math.sqrt(a.ranks.length)), cell = Math.max(10, Math.floor(210 / n));
   let up = 0, down = 0, same = 0;
   const diff = a.ranks.map((r, i) => { const q = b.ranks[i]; if (r < 0 || q < 0) return ['x', 'No result']; const d = eff(r) - eff(q); if (d > 0) { up++; return ['up', `Better by ${d}`]; } if (d < 0) { down++; return ['down', `Worse by ${-d}`]; } same++; return ['same', 'No change']; });
   const grid = (cells, cls) => `<div class="hm-thumb" style="grid-template-columns:repeat(${n},${cell}px)">${cells.map(([c, t]) => `<i class="${cls}${c}" style="width:${cell}px;height:${cell}px" title="${esc(t)}"></i>`).join('')}</div>`;
   const sm = x => grid(x.ranks.map(r => [band(r), tip(r)]), 'hm-');
   const avg = x => x.metrics.average ?? '—';
   body = `<div class="hm-cols"><div class="hm-big"><h4>Earlier · ${esc(new Date(a.created).toLocaleDateString())}</h4>${sm(a)}<p class="hm-sum">Avg rank <b>${avg(a)}</b> · Top 3 <b>${a.metrics.top3 ?? '—'}%</b></p></div><div class="hm-big"><h4>Later · ${esc(new Date(b.created).toLocaleDateString())}</h4>${sm(b)}<p class="hm-sum">Avg rank <b>${avg(b)}</b> · Top 3 <b>${b.metrics.top3 ?? '—'}%</b></p></div><div class="hm-big"><h4>Change</h4>${grid(diff, 'hm-d-')}<p class="hm-sum"><b style="color:#1e8e3e">${up} better</b> · <b style="color:#c4452a">${down} worse</b> · ${same} same</p></div></div><p class="muted" style="font-size:12px">Green means better, red worse, grey unchanged. Not found counts as 21+. Hover a square for the exact change.</p>`;
  }
  const m = document.createElement('div'); m.className = 'hm-modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-label', 'Compare two scans');
  m.innerHTML = `<div class="hm-dlg"><div style="display:flex;justify-content:space-between;align-items:center"><h3 style="margin:0">Compare scans · ${esc(a.keyword)} · ${esc(a.business_name)}</h3><button type="button" class="secondary" id="hm-close">Close</button></div>${body}</div>`;
  document.body.append(m);
  m.addEventListener('click', e => { if (e.target === m || e.target.id === 'hm-close') m.remove(); });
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
    tr.querySelector('td').insertAdjacentHTML('afterend', `<td class="hm-cell" data-open="${esc(open.dataset.scan)}"><div class="hm-wrap">${thumb(s)}${s ? trend(s) : ''}</div>${s && s.ranks ? `<label class="hm-cmp"><input type="checkbox" data-cmp="${esc(s.id)}" ${sel.has(s.id) ? 'checked' : ''}>Compare</label>` : ''}</td>`);
   });
   filterBar(); cmpButton(); applyFilter();
  } finally { busy = false; }
 }
 body.addEventListener('change', e => { const cb = e.target.closest('[data-cmp]'); if (!cb) return; if (cb.checked) { if (sel.size >= 2) { cb.checked = false; toast('Pick two scans to compare. Untick one first.'); return; } sel.add(cb.dataset.cmp); } else sel.delete(cb.dataset.cmp); cmpButton(); });
 body.addEventListener('click', e => { if (e.target.closest('.hm-cmp')) return; const c = e.target.closest('.hm-cell'); if (c && c.querySelector('.hm-thumb')) c.closest('tr').querySelector('button[data-scan]')?.click(); });
 new MutationObserver(enhance).observe(body, { childList: true });
 if (body.querySelector('[data-scan]')) enhance();
})();

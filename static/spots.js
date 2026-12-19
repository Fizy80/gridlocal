// Map explorer: save named scan spots (client or business), re-run the last scan from the current target,
// and show the credit cost of the grid right on the map target.
(() => {
 const sel = $('business-select'), latIn = $('center-lat'), lngIn = $('center-lng'), sizeIn = $('size'), radiusIn = $('radius');
 const css = document.createElement('style');
 css.textContent = `.spots{display:grid;gap:10px;padding:12px 0 2px;border-top:1px dashed rgba(13,14,15,.12)}
 .spot-save{display:flex;align-items:center;flex-wrap:wrap;gap:10px}
 .spot-save input{width:280px;max-width:100%;padding:9px 12px}
 .spot-list{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
 .spot-list>span{font-size:11px;font-weight:600;color:var(--muted)}
 .spot-chip{display:inline-flex;align-items:center;border-radius:99px;background:#fff;border:1.5px solid rgba(13,14,15,.12);overflow:hidden}
 .spot-chip button{padding:7px 12px;font-size:12.5px;font-weight:600}
 .spot-chip button:hover{color:var(--orange)}
 .spot-chip .spot-del{padding:7px 10px 7px 4px;color:var(--muted);font-size:15px;line-height:1}
 .spot-chip small{color:var(--muted);font-weight:500;margin-left:6px}
 .scan-target .scan-cost{position:absolute;left:0;top:58px;transform:translateX(-50%);white-space:nowrap;padding:3px 10px;border-radius:99px;background:#fff;color:#0d0e0f;font-size:11px;font-weight:700;box-shadow:0 4px 12px rgba(13,14,15,.3)}
 .scan-target .scan-cost.over{background:#c4452a;color:#fff}`;
 document.head.append(css);

 const box = document.createElement('div'); box.className = 'spots';
 box.innerHTML = '<div class="spot-save"><input id="spot-name" maxlength="60" placeholder="Name this spot (client or business)" autocomplete="off"><button type="button" class="secondary small" id="spot-save">★ Save this spot</button><button type="button" class="secondary small" id="spot-rerun">↻ Re-run last scan here</button></div><div class="spot-list" id="spot-list"></div>';
 $('center-controls').after(box);
 const nameIn = $('spot-name'), listEl = $('spot-list');

 // Spots live in this browser, per account email.
 const key = () => 'gridlocal_spots:' + (state?.account?.email || 'anon');
 const load = () => { try { return JSON.parse(localStorage.getItem(key())) || []; } catch (e) { return []; } };
 const store = spots => localStorage.setItem(key(), JSON.stringify(spots));
 const bizName = id => state?.businesses?.find(b => b.id === id)?.name;

 function render() {
  const spots = load().filter(s => !s.business_id || state?.businesses?.some(b => b.id === s.business_id));
  listEl.replaceChildren();
  if (!spots.length) { const hint = document.createElement('span'); hint.textContent = 'No saved spots yet. Move the target, name it and press Save.'; listEl.append(hint); return; }
  const label = document.createElement('span'); label.textContent = 'Saved spots:'; listEl.append(label);
  spots.forEach(s => {
   const chip = document.createElement('span'); chip.className = 'spot-chip';
   const go = document.createElement('button'); go.type = 'button'; go.textContent = s.name;
   const biz = bizName(s.business_id); if (biz && biz !== s.name) { const sm = document.createElement('small'); sm.textContent = biz; go.append(sm); }
   go.onclick = () => useSpot(s);
   const del = document.createElement('button'); del.type = 'button'; del.className = 'spot-del'; del.textContent = '×'; del.title = 'Delete this spot'; del.setAttribute('aria-label', 'Delete ' + s.name);
   del.onclick = () => { store(load().filter(x => x.id !== s.id)); render(); };
   chip.append(go, del); listEl.append(chip);
  });
 }
 function useSpot(s) {
  if (s.business_id && sel.value !== s.business_id && [...sel.options].some(o => o.value === s.business_id)) {
   sel.value = s.business_id; sel.dispatchEvent(new Event('change', { bubbles: true }));
  }
  setTimeout(() => { // after the business switch has put the center back on the business
   if (s.size) { sizeIn.value = s.size; ['input', 'change'].forEach(e => sizeIn.dispatchEvent(new Event(e, { bubbles: true }))); }
   if (s.radius) { radiusIn.value = s.radius; ['input', 'change'].forEach(e => radiusIn.dispatchEvent(new Event(e, { bubbles: true }))); }
   latIn.value = s.lat; lngIn.value = s.lng; latIn.dispatchEvent(new Event('change', { bubbles: true }));
   if (GridMap.map) GridMap.map.setZoom(13);
   toast('Scan center set to “' + s.name + '”.');
  }, 40);
 }
 $('spot-save').onclick = () => {
  if (!latIn.value || !lngIn.value) return toast('Move the target first, or search for an address.');
  const name = nameIn.value.trim() || (bizName(sel.value) ? bizName(sel.value) + ' spot' : '');
  if (!name) return toast('Give this spot a name.');
  const spot = { id: 's' + Date.now().toString(36), name, business_id: sel.value || '', lat: Number(latIn.value), lng: Number(lngIn.value), size: Number(sizeIn.value), radius: Number(radiusIn.value) };
  store([...load().filter(x => x.name.toLowerCase() !== name.toLowerCase()), spot]);
  nameIn.value = ''; render(); toast('Saved “' + name + '”.');
 };
 nameIn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('spot-save').click(); } });

 // Re-run the business's most recent scan (same keyword, platform and grid) from the current target.
 $('spot-rerun').onclick = () => {
  const last = state?.scans?.find(s => s.business_id === sel.value);
  if (!last) return toast('No earlier scan for this business yet. Run one first.');
  if (!latIn.value || !lngIn.value) return toast('Move the target first.');
  selectPlatform(last.platform || 'google_maps');
  $('keyword').value = last.keyword;
  sizeIn.value = last.size; radiusIn.value = Math.round(last.spacing * (last.size - 1) / 2 * 10) / 10;
  ['input', 'change'].forEach(e => { sizeIn.dispatchEvent(new Event(e, { bubbles: true })); radiusIn.dispatchEvent(new Event(e, { bubbles: true })); });
  $('scan-form').requestSubmit ? $('scan-form').requestSubmit() : $('run-scan').click();
 };

 // Credit cost shown on the map target, updating with grid size and platform.
 const pill = document.createElement('div'); pill.className = 'scan-cost';
 function updateCost() {
  const target = document.querySelector('.scan-target');
  if (!target) return;
  if (pill.parentElement !== target) target.append(pill);
  const n = Number(sizeIn.value), points = n * n, credits = points * rateFor(selectedPlatform);
  const left = state?.credit?.left, admin = state?.account?.admin;
  const over = !admin && left !== undefined && credits > left;
  pill.className = 'scan-cost' + (over ? ' over' : '');
  pill.textContent = `${points} points · ${credits.toLocaleString()} credits` + (over ? ' · not enough' : '');
 }
 sizeIn.addEventListener('change', updateCost);
 setInterval(() => { updateCost(); if (!listEl.dataset.mail || listEl.dataset.mail !== key()) { listEl.dataset.mail = key(); render(); } }, 500);
 render();
})();

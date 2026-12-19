// Scan center: drag the map to put the orange target where the scan should start. The scan runs from the target,
// which is not necessarily the business's own location, so the page says so and offers a reset.
(() => {
 const css = document.createElement('style');
 css.textContent = `
 .scan-target{position:absolute;left:50%;top:50%;width:0;height:0;z-index:5;pointer-events:none}
 .scan-target i{position:absolute;left:-22px;top:-22px;width:44px;height:44px;border-radius:50%;border:3px solid #ff6a3d;background:rgba(255,106,61,.12);box-shadow:0 0 0 2px #fff,0 6px 16px rgba(13,14,15,.35)}
 .scan-target i::before,.scan-target i::after{content:'';position:absolute;background:#ff6a3d}
 .scan-target i::before{left:50%;top:-9px;bottom:-9px;width:2px;margin-left:-1px}
 .scan-target i::after{top:50%;left:-9px;right:-9px;height:2px;margin-top:-1px}
 .scan-target b{position:absolute;left:0;top:30px;transform:translateX(-50%);white-space:nowrap;padding:4px 10px;border-radius:99px;background:#0d0e0f;color:#fff;font-size:10.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
 .scan-target.custom b{background:#ff6a3d}
 #center-note{flex:0 0 100%;margin:0;font-size:12px;color:var(--muted)}
 #center-note.custom{color:#c4452a;font-weight:600}
 .city .scan-target{display:none}`;
 document.head.append(css);

 const sel = $('business-select'), latIn = $('center-lat'), lngIn = $('center-lng');
 const target = document.createElement('div'); target.className = 'scan-target';
 target.innerHTML = '<i></i><b>Scan center</b>';
 const note = document.createElement('p'); note.id = 'center-note';
 $('center-controls').append(note);
 $('reset-center').textContent = 'Reset to business location';
 $('use-map-center').hidden = true; // dragging the map now sets the center automatically
 $('center-controls').firstElementChild.textContent = 'Scan center (drag the map to move it):';

 const km = (a, b) => {
  const r = x => x * Math.PI / 180, dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371.0088 * 2 * Math.asin(Math.sqrt(h));
 };
 const compass = (a, b) => {
  const r = x => x * Math.PI / 180, y = Math.sin(r(b.lng - a.lng)) * Math.cos(r(b.lat));
  const x = Math.cos(r(a.lat)) * Math.sin(r(b.lat)) - Math.sin(r(a.lat)) * Math.cos(r(b.lat)) * Math.cos(r(b.lng - a.lng));
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((Math.atan2(y, x) * 180 / Math.PI) + 360) % 360 / 45) % 8];
 };
 function refresh() {
  const b = state?.businesses?.find(x => x.id === sel.value);
  const c = { lat: Number(latIn.value), lng: Number(lngIn.value) };
  if (!b || !latIn.value || !lngIn.value || Number.isNaN(c.lat)) { note.textContent = ''; note.className = ''; target.classList.remove('custom'); return; }
  const d = km(b, c), custom = d > 0.03;
  target.classList.toggle('custom', custom);
  note.className = custom ? 'custom' : '';
  note.textContent = custom
   ? `Scan center: ${c.lat.toFixed(5)}, ${c.lng.toFixed(5)} · a custom point ${d < 10 ? d.toFixed(1) : Math.round(d)} km ${compass(b, c)} of ${b.name}. The scan runs from this target, not from the business location.`
   : `Scan center: ${c.lat.toFixed(5)}, ${c.lng.toFixed(5)} · the business location (${b.name}). Drag the map to scan from somewhere else.`;
 }
 function panToFields() {
  const lat = Number(latIn.value), lng = Number(lngIn.value);
  if (GridMap.map && latIn.value && lngIn.value && !Number.isNaN(lat) && !Number.isNaN(lng)) GridMap.map.panTo({ lat, lng });
 }

 let attached = null;
 function attach() {
  const map = GridMap.map; if (!map || attached === map) return;
  attached = map;
  const host = $('map'); if (!host.contains(target)) host.append(target);
  map.addListener('dragend', () => {
   const c = map.getCenter(); latIn.value = c.lat().toFixed(7); lngIn.value = c.lng().toFixed(7); refresh();
  });
 }
 const render = GridMap.render;
 GridMap.render = async function () { const r = await render.apply(this, arguments); attach(); refresh(); return r; };
 setInterval(() => { attach(); if (GridMap.map && !$('map').contains(target)) $('map').append(target); refresh(); }, 1000);

 sel.addEventListener('change', () => setTimeout(() => { panToFields(); refresh(); }, 0));
 $('reset-center').addEventListener('click', () => setTimeout(() => { panToFields(); refresh(); }, 0));
 [latIn, lngIn].forEach(i => i.addEventListener('change', () => { panToFields(); refresh(); }));
})();

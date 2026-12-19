// Map explorer: address search that moves the scan center, and a live preview of the grid around the target.
(() => {
 const latIn = $('center-lat'), lngIn = $('center-lng'), sizeIn = $('size'), radiusIn = $('radius');
 const css = document.createElement('style');
 css.textContent = `.addr-search{position:relative;padding-bottom:4px}
 .addr-search input{height:44px}
 .addr-search .suggestions{position:absolute;left:0;right:0;top:100%;z-index:30;margin-top:4px}
 .grid-dot{width:10px;height:10px;border-radius:50%;background:#ff6a3d;border:2px solid #fff;box-shadow:0 2px 5px rgba(13,14,15,.35)}`;
 document.head.append(css);

 // ---- address search ----
 const wrap = document.createElement('div'); wrap.className = 'addr-search';
 wrap.innerHTML = '<label>Find an address or place<input id="center-search" placeholder="Type an address to move the scan center there" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="center-suggest"></label><ul class="suggestions" id="center-suggest" role="listbox" hidden></ul>';
 $('center-controls').before(wrap);
 const box = $('center-search'), ul = $('center-suggest');
 let lib = null, token = null, seq = 0, timer = 0;
 const places = async () => {
  if (lib) return lib;
  if (!await GridMap.load()) throw Error('Google Maps is not connected.');
  return lib = await google.maps.importLibrary('places');
 };
 const hide = () => { ul.hidden = true; ul.replaceChildren(); ul.active = -1; };
 const setActive = i => {
  const items = [...ul.children]; if (!items.length) return;
  ul.active = (i + items.length) % items.length;
  items.forEach((li, n) => li.classList.toggle('active', n === ul.active));
 };
 async function pick(prediction) {
  hide();
  try {
   const place = prediction.toPlace();
   await place.fetchFields({ fields: ['displayName', 'formattedAddress', 'location'] });
   token = null;
   box.value = place.formattedAddress || place.displayName || '';
   latIn.value = place.location.lat().toFixed(7); lngIn.value = place.location.lng().toFixed(7);
   latIn.dispatchEvent(new Event('change', { bubbles: true })); // center.js pans the map and updates the label
   if (GridMap.map) GridMap.map.setZoom(14);
   toast('Scan center moved. Drag the map to fine-tune it.');
  } catch (err) { toast('Could not look up that place.'); }
 }
 async function suggest(query) {
  const mine = ++seq;
  if (query.trim().length < 3) { hide(); return; }
  try {
   const { AutocompleteSuggestion, AutocompleteSessionToken } = await places();
   token = token || new AutocompleteSessionToken();
   const { suggestions } = await AutocompleteSuggestion.fetchAutocompleteSuggestions({ input: query, sessionToken: token });
   if (mine !== seq) return;
   ul.replaceChildren();
   suggestions.filter(s => s.placePrediction).slice(0, 5).forEach(s => {
    const p = s.placePrediction, li = document.createElement('li'); li.setAttribute('role', 'option');
    const main = document.createElement('b'); main.textContent = p.mainText?.text || p.text.text;
    const sub = document.createElement('span'); sub.textContent = p.secondaryText?.text || '';
    li.append(main, sub); li.addEventListener('mousedown', e => { e.preventDefault(); pick(p); }); ul.append(li);
   });
   ul.hidden = !ul.children.length; ul.active = -1;
  } catch (err) { if (mine === seq) { hide(); toast(/not connected/i.test(err.message) ? err.message : 'Address search is unavailable right now.'); } }
 }
 box.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => suggest(box.value), 250); });
 box.addEventListener('keydown', e => {
  if (ul.hidden) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); setActive(ul.active + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(ul.active - 1); }
  else if (e.key === 'Enter') { e.preventDefault(); (ul.children[Math.max(0, ul.active)])?.dispatchEvent(new Event('mousedown', { cancelable: true })); }
  else if (e.key === 'Escape') { e.preventDefault(); hide(); }
 });
 box.addEventListener('blur', () => setTimeout(hide, 150));

 // ---- live grid preview ----
 let rect = null, dots = [], on = false, dragging = false, drawn = '', raf = 0, attached = null;
 const clear = () => { rect?.setMap(null); rect = null; dots.forEach(d => { d.map = null; }); dots = []; drawn = ''; };
 function currentCenter() {
  if (dragging && GridMap.map) { const c = GridMap.map.getCenter(); return { lat: c.lat(), lng: c.lng() }; }
  const lat = Number(latIn.value), lng = Number(lngIn.value);
  return latIn.value && lngIn.value && !Number.isNaN(lat) && !Number.isNaN(lng) ? { lat, lng } : null;
 }
 function draw() {
  raf = 0;
  const map = GridMap.map, c = currentCenter();
  if (!map || !c || !on || isCity(selectedPlatform) || !google.maps.marker?.AdvancedMarkerElement) { if (!on || !map) clear(); return; }
  const n = Number(sizeIn.value), r = Number(radiusIn.value);
  if (!(n >= 2) || !(r > 0)) return;
  const key = [c.lat.toFixed(6), c.lng.toFixed(6), n, r].join('|');
  if (key === drawn) return; drawn = key;
  const kLat = 111.32, kLng = 111.32 * Math.cos(c.lat * Math.PI / 180), step = 2 * r / (n - 1);
  const bounds = { north: c.lat + r / kLat, south: c.lat - r / kLat, east: c.lng + r / kLng, west: c.lng - r / kLng };
  if (!rect) rect = new google.maps.Rectangle({ map, bounds, clickable: false, strokeColor: '#ff6a3d', strokeOpacity: .9, strokeWeight: 2, fillColor: '#ff6a3d', fillOpacity: .06 });
  else rect.setBounds(bounds);
  if (dots.length !== n * n) {
   dots.forEach(d => { d.map = null; }); dots = [];
   for (let i = 0; i < n * n; i++) { const el = document.createElement('div'); el.className = 'grid-dot'; dots.push(new google.maps.marker.AdvancedMarkerElement({ map, position: c, content: el, zIndex: 1 })); }
  }
  for (let row = 0; row < n; row++) for (let col = 0; col < n; col++)
   dots[row * n + col].position = { lat: c.lat + (r - row * step) / kLat, lng: c.lng + (-r + col * step) / kLng };
 }
 const schedule = () => { if (!raf) raf = requestAnimationFrame(draw); };
 const show = () => { on = true; schedule(); };

 function attach() {
  const map = GridMap.map; if (!map || attached === map) return; attached = map;
  map.addListener('dragstart', () => { dragging = true; on = true; });
  map.addListener('drag', schedule);
  map.addListener('dragend', () => { dragging = false; setTimeout(schedule, 0); });
 }
 const render = GridMap.render;
 GridMap.render = async function () { on = false; clear(); const r = await render.apply(this, arguments); attach(); return r; };
 [sizeIn, radiusIn].forEach(i => ['input', 'change'].forEach(ev => i.addEventListener(ev, show)));
 [latIn, lngIn].forEach(i => i.addEventListener('change', show));
 // With no scan on screen (for example right after switching business) the preview shows where the next scan would run.
 setInterval(() => {
  attach();
  if (GridMap.map && typeof scan !== 'undefined' && !scan && !on) on = true;
  if (on) schedule();
 }, 1000);
})();

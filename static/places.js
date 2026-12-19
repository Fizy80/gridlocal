// "Add a location": search Google Places for the business so the name, address, coordinates and listing ID
// are filled in automatically. If the business is not on Google Maps, the "+" button adds it by address.
(() => {
 const form = $('business-form'), nameIn = $('biz-name'), nameList = $('biz-suggestions'), status = $('biz-status');
 const addrRow = $('biz-address-row'), addrIn = $('biz-address'), addrList = $('addr-suggestions'), plus = $('add-manual');
 let lib = null, token = null, seq = 0, timers = {}, manual = false, picked = null, manualGeo = null;

 async function places() {
  if (lib) return lib;
  if (!await GridMap.load()) throw Error('Google Maps is not connected.');
  lib = await google.maps.importLibrary('places');
  return lib;
 }
 const friendly = err => /not connected/i.test(err.message) ? err.message
  : 'Business search is unavailable right now. In Google Cloud, make sure “Places API (New)” is enabled for your Maps key.';
 function say(text, kind) { status.textContent = text || ''; status.className = 'place-status ' + (kind || ''); status.hidden = !text; }
 function hide(list) { list.hidden = true; list.replaceChildren(); list.active = -1; }
 function setActive(list, i) {
  const items = [...list.children]; if (!items.length) return;
  list.active = (i + items.length) % items.length;
  items.forEach((li, n) => li.classList.toggle('active', n === list.active));
 }

 // Draw suggestions. `extra` is an optional last row (the "add manually" row under the name field).
 function draw(list, predictions, onPick, extra) {
  list.replaceChildren();
  predictions.forEach(p => {
   const li = document.createElement('li'); li.setAttribute('role', 'option');
   const main = document.createElement('b'); main.textContent = p.mainText?.text || p.text.text;
   const sub = document.createElement('span'); sub.textContent = p.secondaryText?.text || '';
   li.append(main, sub);
   li.addEventListener('mousedown', e => { e.preventDefault(); onPick(p); });
   list.append(li);
  });
  if (extra) {
   const li = document.createElement('li'); li.className = 'add'; li.setAttribute('role', 'option');
   li.textContent = extra.label; li.addEventListener('mousedown', e => { e.preventDefault(); extra.run(); });
   list.append(li);
  }
  list.hidden = !list.children.length; list.active = -1;
 }

 async function suggest(list, query, onPick, extraFor) {
  const mine = ++seq;
  if (query.trim().length < 2) { hide(list); return; }
  try {
   const { AutocompleteSuggestion, AutocompleteSessionToken } = await places();
   token = token || new AutocompleteSessionToken();
   const { suggestions } = await AutocompleteSuggestion.fetchAutocompleteSuggestions({ input: query, sessionToken: token });
   if (mine !== seq) return;
   const found = suggestions.filter(s => s.placePrediction).slice(0, 5).map(s => s.placePrediction);
   draw(list, found, onPick, extraFor && extraFor(query));
   if (extraFor) say(found.length ? '' : 'We couldn’t find that on Google Maps. Press + to add it by address.', found.length ? '' : 'warn');
  } catch (err) { if (mine === seq) { hide(list); say(friendly(err), 'err'); } }
 }
 function onType(input, list, onPick, extraFor) {
  clearTimeout(timers[input.id]);
  timers[input.id] = setTimeout(() => suggest(list, input.value, onPick, extraFor), 250);
 }
 function keys(input, list) {
  input.addEventListener('keydown', e => {
   if (list.hidden) return;
   if (e.key === 'ArrowDown') { e.preventDefault(); setActive(list, list.active + 1); }
   else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(list, list.active - 1); }
   else if (e.key === 'Enter' && list.active >= 0) { e.preventDefault(); list.children[list.active].dispatchEvent(new Event('mousedown', { cancelable: true })); }
   else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hide(list); }
  });
  input.addEventListener('blur', () => setTimeout(() => hide(list), 150));
 }

 async function details(prediction) {
  const place = prediction.toPlace();
  await place.fetchFields({ fields: ['displayName', 'formattedAddress', 'location', 'id'] });
  token = null; // one search session ends when a suggestion is chosen
  return { name: place.displayName || '', address: place.formattedAddress || '', lat: place.location.lat(), lng: place.location.lng(), place_id: place.id || '' };
 }

 async function pickBusiness(prediction) {
  hide(nameList); say('Looking up the details…');
  try {
   picked = await details(prediction);
   nameIn.value = picked.name; addrIn.value = picked.address; addrIn.readOnly = true; addrRow.hidden = false;
   const twin = (state?.businesses || []).find(b => (picked.place_id && b.place_id === picked.place_id) || b.name.trim().toLowerCase() === picked.name.trim().toLowerCase());
   if (twin) say('⚠ “' + twin.name + '” is already in your locations' + (twin.place_id === picked.place_id ? ' (same Google listing)' : '') + '. You can still save it again.', 'warn');
   else say('✓ Found on Google Maps. Address and listing are filled in.', 'ok');
  } catch (err) { picked = null; say(friendly(err), 'err'); }
 }
 async function pickAddress(prediction) {
  hide(addrList);
  try {
   const hit = await details(prediction);
   addrIn.value = hit.address; manualGeo = { address: hit.address, lat: hit.lat, lng: hit.lng };
   say('✓ Address found on the map.', 'ok');
  } catch (err) { manualGeo = null; say(friendly(err), 'err'); }
 }

 function startManual() {
  manual = true; picked = null; manualGeo = null; hide(nameList);
  addrIn.readOnly = false; addrIn.value = ''; addrRow.hidden = false; plus.classList.add('on');
  say('Not on Google Maps? Enter the street address and we’ll place it on the map. Google Maps scans need a Google listing, so this location can be scanned on Apple Maps and with sample data.', 'warn');
  addrIn.focus();
 }
 function reset() {
  manual = false; picked = null; manualGeo = null; seq++; token = null;
  form.reset(); addrIn.readOnly = false; addrRow.hidden = true; plus.classList.remove('on');
  hide(nameList); hide(addrList); say('');
 }

 // Fallback: turn a typed address into coordinates with Places text search (same API, nothing extra to enable).
 async function locate(address) {
  const { Place } = await places();
  const { places: hits } = await Place.searchByText({ textQuery: address, fields: ['formattedAddress', 'location'], maxResultCount: 1 });
  if (!hits || !hits.length) throw Error('We couldn’t find that address on the map. Check the spelling or add the city.');
  return { address: hits[0].formattedAddress || address, lat: hits[0].location.lat(), lng: hits[0].location.lng() };
 }

 nameIn.addEventListener('input', () => {
  if (picked) { picked = null; addrRow.hidden = manual ? false : true; addrIn.value = ''; addrIn.readOnly = false; say(''); }
  if (!manual) onType(nameIn, nameList, pickBusiness, q => ({ label: '+  Add “' + q.trim() + '” manually', run: startManual }));
 });
 addrIn.addEventListener('input', () => { if (manual) { manualGeo = null; onType(addrIn, addrList, pickAddress); } });
 keys(nameIn, nameList); keys(addrIn, addrList);
 plus.onclick = () => { if (!manual) startManual(); else { addrIn.focus(); } };

 form.onsubmit = async e => {
  e.preventDefault();
  const button = form.querySelector('button.primary'); button.disabled = true;
  try {
   const name = nameIn.value.trim();
   if (!name) throw Error('Enter your business name.');
   let spot = picked;
   if (!spot) {
    if (!manual) throw Error('Pick your business from the suggestions, or press + to add it by address.');
    const address = addrIn.value.trim();
    if (!address) throw Error('Enter the business address.');
    spot = { ...(manualGeo && manualGeo.address === address ? manualGeo : await locate(address)), name, place_id: '' };
   }
   const result = await api('businesses', { name: spot.name || name, address: String(spot.address).slice(0, 200), lat: spot.lat, lng: spot.lng, place_id: spot.place_id || '' });
   await refresh(); $('business-select').value = result.id; syncCenter(true); $('business-dialog').close(); reset(); if (!window.addedFromSelect) view('businesses'); window.addedFromSelect = false; $('business-select').dispatchEvent(new Event('change')); toast('Location saved and selected.');
  } catch (err) { say(err.message, 'err'); toast(err.message); }
  finally { button.disabled = false; }
 };

 $('load-preset').onclick = async () => {
  try {
   const p = await (await fetch('/first-scan.json')).json();
   picked = { name: p.name, address: p.address, lat: p.lat, lng: p.lng, place_id: p.place_id };
   nameIn.value = p.name; addrIn.value = p.address; addrIn.readOnly = true; addrRow.hidden = false; say('✓ Preset loaded.', 'ok');
   $('keyword').value = p.keyword; $('size').value = p.size; $('radius').value = p.spacing * (p.size - 1) / 2;
   $('center-lat').value = p.lat; $('center-lng').value = p.lng; cost();
  } catch (e) { toast('Could not load the business preset.'); }
 };

 $('business-dialog').addEventListener('close', () => { window.addedFromSelect = false; });
 // "＋ Add a business…" entry at the bottom of the Business dropdown on the scan form.
 const sel = $('business-select'); let lastReal = '';
 const ensureAdd = () => {
  if (sel.querySelector('option[data-add]')) return;
  const o = document.createElement('option'); o.value = ''; o.dataset.add = '1'; o.textContent = '＋ Add a business…'; sel.append(o);
 };
 new MutationObserver(ensureAdd).observe(sel, { childList: true }); ensureAdd();
 const remember = () => { if (sel.value) lastReal = sel.value; };
 ['mousedown', 'focus', 'keydown'].forEach(ev => sel.addEventListener(ev, remember));
 // Switching to a different business clears the previous business's metrics, map pins and report.
 const resetResults = () => {
  if (typeof scan === 'undefined' || !scan || scan.business_id === sel.value) return;
  clearTimeout(pollTimer); scan = null;
  GridMap.revision++; GridMap.markers.forEach(m => { m.map = null; }); GridMap.markers = [];
  const b = state?.businesses.find(x => x.id === sel.value);
  if (GridMap.map && b) {
   GridMap.map.setCenter({ lat: b.lat, lng: b.lng }); GridMap.map.setZoom(12);
   if (google.maps.marker?.AdvancedMarkerElement) { // target sign at the business; the next scan's render() removes it
    const pin = document.createElement('div'); pin.textContent = '◎'; pin.title = b.name;
    pin.style.cssText = 'width:38px;height:38px;border-radius:50%;display:grid;place-items:center;background:#0d0e0f;color:#ff6a3d;font-size:24px;line-height:1;border:3px solid #fff;box-shadow:0 6px 14px rgba(13,14,15,.35)';
    GridMap.markers.push(new google.maps.marker.AdvancedMarkerElement({ map: GridMap.map, position: { lat: b.lat, lng: b.lng }, content: pin, title: b.name }));
   }
  }
  ['average', 'top3', 'found', 'coverage'].forEach(id => { $(id).textContent = '—'; });
  $('found-note').textContent = 'Visibility across your search area'; $('coverage-note').textContent = 'Distance between outer grid points';
  $('map-title').textContent = 'Ranking heatmap'; $('map-subtitle').textContent = ''; $('scan-label').textContent = '';
  $('data-banner').hidden = true; $('post-scan-report').innerHTML = ''; $('rank-chart').innerHTML = ''; $('row-chart').innerHTML = ''; $('runs-panel').innerHTML = '';
  $('point-title').textContent = 'A closer look.'; $('point-description').textContent = 'Select a colored point to explore the local results.';
  $('point-results').innerHTML = '<div class="point-placeholder">⌖</div><p class="muted">Every point tells a different story.</p>';
 };
 document.addEventListener('click', e => { if (e.target.closest('button[data-business]')) resetResults(); }); // "Explore location" cards
 sel.addEventListener('change', e => {
  if (!sel.selectedOptions[0]?.dataset.add) { remember(); resetResults(); return; }
  e.stopImmediatePropagation();
  const back = [...sel.options].find(o => o.value && o.value === lastReal) || [...sel.options].find(o => o.value);
  sel.value = back ? back.value : '';
  window.addedFromSelect = true; window.openBusinessDialog();
 }, true);

 window.openBusinessDialog = () => {
  reset(); $('business-dialog').showModal(); nameIn.focus();
  places().catch(err => say(friendly(err), 'err')); // warm up Google Maps and surface key problems early
 };
 $('business-dialog').addEventListener('close', reset);
})();

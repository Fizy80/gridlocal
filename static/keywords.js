// Keyword ideas: suggests what customers would search for, based on the selected business
// (its Google Maps category when the listing is linked, plus its name and city).
(() => {
 // Each rule: re matches the category text and business name; noun is the main search term;
 // services are more specific searches; emergency adds "emergency <noun>".
 const RULES = [
  {re: /\bev\b|electric vehicle|charger|charging station/, noun: 'ev charger installer', emergency: false,
   services: ['ev charger installation', 'home ev charger installation', 'level 2 ev charger installer', 'ev charger electrician', 'tesla wall connector installation', 'electric vehicle charger installation']},
  {re: /heat pump|mini[- ]?split|ductless/, noun: 'heat pump installer', emergency: false,
   services: ['heat pump installation', 'heat pump repair', 'ductless heat pump installer', 'heat pump replacement', 'air source heat pump installer', 'heat pump company']},
  {re: /hvac|heating|furnace|air condition|cooling|boiler/, noun: 'hvac company', emergency: true,
   services: ['furnace repair', 'furnace installation', 'air conditioning repair', 'ac installation', 'heating repair', 'boiler repair']},
  {re: /plumb/, noun: 'plumber', emergency: true,
   services: ['drain cleaning', 'water heater installation', 'leak repair', 'plumbing repair', 'clogged drain', 'burst pipe repair']},
  {re: /electric(?!\s*vehicle)/, noun: 'electrician', emergency: true,
   services: ['residential electrician', 'commercial electrician', 'electrical panel upgrade', 'electrical repair', 'panel replacement', 'outlet installation']},
  {re: /roof/, noun: 'roofer', emergency: true,
   services: ['roof repair', 'roof replacement', 'roofing contractor', 'roof leak repair', 'hail damage roof repair', 'shingle roof replacement']},
  {re: /paint/, noun: 'painter', emergency: false,
   services: ['house painter', 'interior painting', 'exterior painting', 'commercial painting', 'cabinet painting', 'painting contractor']},
  {re: /\bden(tist|tal|ture)|orthodont/, noun: 'dentist', emergency: true,
   services: ['family dentist', 'cosmetic dentist', 'teeth whitening', 'dental implants', 'invisalign', 'dental cleaning', 'pediatric dentist']},
  {re: /optom|\beye (care|clinic|doctor|exam|centre|center)|optic|ophthalm|vision care/, noun: 'optometrist', emergency: false,
   services: ['eye doctor', 'eye exam', 'kids eye exam', 'contact lens exam', 'prescription glasses', 'eyeglasses store', 'dry eye treatment']},
  {re: /veterin|animal hospital|\bvet\b|pet clinic/, noun: 'vet', emergency: true,
   services: ['veterinarian', 'animal hospital', 'pet clinic', 'dog vaccinations', '24 hour vet', 'cat vet']},
  {re: /chiropract/, noun: 'chiropractor', emergency: false,
   services: ['back pain treatment', 'chiropractic adjustment', 'sports injury chiropractor', 'neck pain relief', 'massage therapy', 'physiotherapy']},
  {re: /physio|physical therap|massage|osteopath/, noun: 'physiotherapist', emergency: false,
   services: ['massage therapist', 'sports physiotherapy', 'registered massage therapy', 'back pain physiotherapy', 'sports injury clinic', 'osteopath']},
  {re: /lawyer|attorney|law firm|\blaw\b|legal/, noun: 'lawyer', emergency: false,
   services: ['family lawyer', 'divorce lawyer', 'personal injury lawyer', 'real estate lawyer', 'criminal defense lawyer', 'estate lawyer']},
  {re: /account|bookkeep|\btax\b|\bcpa\b/, noun: 'accountant', emergency: false,
   services: ['tax accountant', 'small business accountant', 'bookkeeping services', 'tax preparation', 'cpa', 'payroll services']},
  {re: /real estate|realtor|realty/, noun: 'real estate agent', emergency: false,
   services: ['realtor', 'real estate broker', 'homes for sale', 'home buyer agent', 'listing agent', 'condo realtor']},
  {re: /insurance/, noun: 'insurance broker', emergency: false,
   services: ['home insurance', 'car insurance', 'business insurance', 'life insurance', 'insurance agent', 'commercial insurance']},
  {re: /locksmith/, noun: 'locksmith', emergency: true,
   services: ['car lockout', 'lock change', 'house lockout', 'key replacement', 'rekey locks', 'commercial locksmith']},
  {re: /pest|exterminat/, noun: 'pest control', emergency: true,
   services: ['rodent control', 'bed bug treatment', 'ant exterminator', 'wasp nest removal', 'termite control', 'mouse exterminator']},
  {re: /clean|maid|janitor/, noun: 'cleaning service', emergency: false,
   services: ['house cleaning', 'maid service', 'office cleaning', 'deep cleaning', 'move out cleaning', 'commercial cleaning']},
  {re: /landscap|lawn|garden|tree service/, noun: 'landscaper', emergency: false,
   services: ['lawn care', 'lawn mowing service', 'tree removal', 'garden design', 'snow removal', 'yard cleanup']},
  {re: /mov(er|ing)|relocation/, noun: 'movers', emergency: false,
   services: ['moving company', 'local movers', 'long distance movers', 'packing services', 'furniture movers', 'apartment movers']},
  {re: /renovat|remodel|general contractor|construction|builder/, noun: 'general contractor', emergency: false,
   services: ['home renovation', 'kitchen renovation', 'bathroom renovation', 'basement renovation', 'home remodeling', 'renovation contractor']},
  {re: /\bauto|mechanic|car repair|garage|brake|oil change|collision|\btires?\b/, noun: 'auto repair shop', emergency: false,
   services: ['mechanic', 'oil change', 'brake repair', 'tire shop', 'car inspection', 'collision repair']},
  {re: /salon|barber|hair|beauty|nail|\bspa\b|lash|brow/, noun: 'hair salon', emergency: false,
   services: ['barber', 'nail salon', 'haircut', 'hair colour', 'balayage', 'lash extensions']},
  {re: /gym|fitness|yoga|pilates|crossfit/, noun: 'gym', emergency: false,
   services: ['fitness studio', 'personal trainer', 'yoga studio', 'pilates studio', 'crossfit gym', '24 hour gym']},
  {re: /cafe|coffee|espresso|bakery/, noun: 'coffee shop', emergency: false,
   services: ['cafe', 'best coffee', 'breakfast', 'brunch', 'bakery', 'espresso bar']},
  {re: /restaurant|pizza|sushi|bistro|grill|diner|steakhouse|bar and grill/, noun: 'restaurant', emergency: false,
   services: ['best restaurant', 'takeout', 'dinner', 'lunch', 'patio restaurant', 'family restaurant']},
  {re: /doctor|clinic|medical|physician|walk[- ]in/, noun: 'walk in clinic', emergency: false,
   services: ['family doctor', 'urgent care', 'medical clinic', 'doctor accepting patients', 'medical centre', 'after hours clinic']},
 ];
 const GENERIC = new Set(['point_of_interest', 'establishment', 'store', 'food', 'health', 'finance']);
 const memo = new Map();
 const MAIN = 8, MAX = 24;
 let lastAuto = '', autoFor = '';

 function cityFrom(address) {
  const parts = String(address || '').split(',').map(s => s.trim()).filter(Boolean);
  let c = parts.length >= 3 ? parts[parts.length - 3] : parts.length === 2 ? parts[0] : '';
  return /\d/.test(c) ? '' : c;
 }

 function build(b, display, types, locality) {
  const city = (locality || cityFrom(b.address) || '').trim();
  const cat = [display, ...types.filter(t => !GENERIC.has(t)).map(t => t.replace(/_/g, ' '))].join(' ').toLowerCase();
  const text = (cat + ' ' + String(b.name || '')).toLowerCase();
  const rule = RULES.find(r => r.re.test(text));
  const noun = rule ? rule.noun : (display ? display.toLowerCase() : '');
  const basisCat = display || (rule ? rule.noun : '');
  const basis = [b.name, basisCat, city].filter(Boolean).join(' · ');
  if (!noun) return {basis, list: [], brand: b.name || ''};
  const loc = city ? city.toLowerCase() : '';
  const out = [];
  const add = k => { k = String(k).trim().toLowerCase().replace(/\s+/g, ' '); if (k.length >= 2 && k.length <= 120 && !out.includes(k)) out.push(k); };
  add(noun + ' near me');
  if (loc) add(noun + ' ' + loc);
  add('best ' + noun + (loc ? ' ' + loc : ' near me'));
  const svc = rule ? rule.services : [];
  if (rule && rule.emergency) add('emergency ' + noun + ' near me');
  svc.slice(0, 5).forEach(s => add(s + ' near me'));
  // Everything below is shown under "More ideas".
  svc.slice(5).forEach(s => add(s + ' near me'));
  if (loc) svc.slice(0, 4).forEach(s => add(s + ' ' + loc));
  add(noun + ' open now');
  add('affordable ' + noun + ' near me');
  add('top rated ' + noun + (loc ? ' ' + loc : ''));
  if (loc) add(noun + ' in ' + loc);
  if (b.name) add(b.name);
  return {basis, list: out.slice(0, MAX), brand: b.name || ''};
 }

 async function profile(b) {
  if (memo.has(b.id)) return memo.get(b.id);
  const job = (async () => {
   let display = '', types = [], locality = '', failed = false;
   if (b.place_id && !/^0x/i.test(b.place_id)) {
    const ck = 'gl_kw_v1:' + b.place_id;
    let hit = null;
    try { hit = JSON.parse(localStorage.getItem(ck) || 'null'); } catch (e) {}
    if (hit) ({display, types, locality} = hit);
    else {
     try {
      if (await GridMap.load()) {
       const {Place} = await google.maps.importLibrary('places');
       const pl = new Place({id: b.place_id});
       await pl.fetchFields({fields: ['primaryTypeDisplayName', 'types', 'addressComponents']});
       display = pl.primaryTypeDisplayName || '';
       types = pl.types || [];
       const comp = (pl.addressComponents || []).find(x => (x.types || []).includes('locality')) || (pl.addressComponents || []).find(x => (x.types || []).includes('postal_town'));
       locality = comp ? (comp.longText || comp.long_name || '') : '';
       try { localStorage.setItem(ck, JSON.stringify({display, types, locality})); } catch (e) {}
      }
     } catch (e) { failed = true; }
    }
   }
   const result = build(b, display, types, locality);
   if (failed) setTimeout(() => memo.delete(b.id), 0);
   return result;
  })();
  memo.set(b.id, job);
  return job;
 }

 // Monthly searches, when the lookup has come back: the busiest ideas move to the front.
 const volOf = (p, k) => (p.vol && p.vol[k] && Number.isInteger(p.vol[k].v)) ? p.vol[k].v : null;
 const ordered = p => !p.vol ? p.list : p.list.map((k, i) => [k, i]).sort((a, b) => (volOf(p, b[0]) ?? -1) - (volOf(p, a[0]) ?? -1) || a[1] - b[1]).map(x => x[0]);
 const fmtVol = n => n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'K' : String(n);
 function volTag(p, k) {
  if (!p.vol) return '';
  const n = volOf(p, k);
  return n === null ? '<span class="kw-vol none" title="No search volume data">—</span>' : `<span class="kw-vol" title="${n.toLocaleString()} searches per month">${fmtVol(n)}</span>`;
 }

 function chipsHtml(p, active, expanded) {
  const all = ordered(p), shown = expanded ? all : all.slice(0, MAIN);
  return shown.map(k => `<button type="button" class="kw-chip${active.has(k) ? ' on' : ''}" data-kw="${esc(k)}">${esc(k)}${volTag(p, k)}</button>`).join('')
   + (p.list.length > MAIN ? `<button type="button" class="text-button kw-more">${expanded ? 'Fewer ideas' : 'More ideas'}</button>` : '');
 }

 function mount(id, anchorFn, extraClass) {
  let el = $(id);
  if (!el) {
   el = document.createElement('div'); el.id = id; el.className = 'kw-suggest ' + (extraClass || ''); el.hidden = true;
   const anchor = anchorFn(); if (!anchor) return null;
   anchor.after(el);
  }
  return el;
 }

 function headHtml(p, title) {
  const vnote = p.vol ? (p.country ? `Monthly Google searches in ${p.country}` : 'Monthly Google searches') : (p.note ? 'Search volume unavailable right now' : '');
  return `<div class="kw-head"><span class="kw-title">${esc(title || 'Suggested searches')}</span><span class="kw-basis">${esc(p.basis)}</span>${vnote ? `<span class="kw-basis kw-source">${esc(vnote)}</span>` : ''}</div>`;
 }

 // Ask the server for monthly searches (accounts allowed to run paid lookups only). One request per business per page load.
 function loadVolumes(b, p) {
  if (!p.list.length) return Promise.resolve();
  if (!p.volJob) {
   p.volJob = api('keyword-volumes', {business_id: b.id, keywords: p.list}).then(r => {
    if (r && r.available) { p.vol = r.volumes || {}; p.country = r.country || ''; p.note = r.note || ''; if (p.note && !Object.keys(p.vol).length) p.vol = null; }
   }).catch(() => {});
  }
  return p.volJob.then(() => ['kw-suggest', 'kw-suggest-map', 'kw-suggest-campaign'].forEach(id => { const el = $(id); if (el && el._p === p && el._redraw) el._redraw(); }));
 }

 function paint(el, p, activeSet, onPick, title) {
  if (!p) { el.hidden = true; el._redraw = null; el.onclick = null; return; }
  el.hidden = false;
  el._p = p;
  const head = headHtml(p, title);
  if (!p.list.length) {
   el.innerHTML = head + '<p class="kw-hint">We couldn’t tell what kind of business this is. Type what a customer would search, such as “plumber near me”.</p>';
   el._redraw = null; el.onclick = null;
   return;
  }
  const state = {expanded: !!el._expanded};
  const draw = () => { el._expanded = state.expanded; el.innerHTML = headHtml(p, title) + `<div class="kw-chips">${chipsHtml(p, activeSet(), state.expanded)}</div>`; };
  draw();
  el._redraw = draw;
  el.onclick = e => {
   const more = e.target.closest('.kw-more');
   if (more) { state.expanded = !state.expanded; draw(); return; }
   const chip = e.target.closest('.kw-chip');
   if (chip) { onPick(chip.dataset.kw); draw(); }
  };
 }

 // ---- single scan form ----
 let scanSeq = 0;
 function redrawScanChips() { ['kw-suggest', 'kw-suggest-map'].forEach(id => { const e = $(id); if (e && e._redraw) e._redraw(); }); }
 async function updateScan() {
  const sel = $('business-select'); if (!sel || !state) return;
  const b = state.businesses.find(x => x.id === sel.value);
  const el = mount('kw-suggest', () => document.querySelector('#scan-form .scan-main'));
  if (!el) return;
  if (!b) { el.hidden = true; el._redraw = null; const m = $('kw-suggest-map'); if (m) { m.hidden = true; m._redraw = null; } return; }
  const mine = ++scanSeq;
  const p = await profile(b);
  if (mine !== scanSeq) return;
  const kw = $('keyword');
  const active = () => new Set([kw.value.trim().toLowerCase()]);
  paint(el, p, active, k => { kw.value = k; lastAuto = k; redrawScanChips(); });
  // The same ideas sit above the map, so the next search is one click away from the results.
  const mapEl = mount('kw-suggest-map', () => document.querySelector('.map-card .map-heading'), 'in-map');
  if (mapEl) paint(mapEl, p, active, k => {
   kw.value = k; lastAuto = k; redrawScanChips();
   const form = $('scan-form');
   if (form) { form.scrollIntoView({behavior: 'smooth', block: 'center'}); kw.focus({preventScroll: true}); }
  }, 'Try another search');
  loadVolumes(b, p);
  // Pre-fill the keyword only when the business changes, and never over something the user typed.
  if (b.id !== autoFor) {
   autoFor = b.id;
   const cur = kw.value.trim().toLowerCase();
   if (p.list.length && (cur === '' || cur === lastAuto.toLowerCase() || cur === 'dentist near me') && cur !== p.list[0]) {
    kw.value = p.list[0]; lastAuto = p.list[0];
    if (el._redraw) el._redraw();
   }
  }
 }

 // ---- campaign form ----
 let campSeq = 0;
 async function updateCampaign() {
  const ta = $('campaign-keywords'); if (!ta || !state || !state.businesses.length) return;
  const el = mount('kw-suggest-campaign', () => ta.closest('label'), 'in-campaign');
  if (!el) return;
  const checked = [...document.querySelectorAll('#campaign-locations input:checked')].map(x => x.value);
  const b = state.businesses.find(x => x.id === checked[0]) || state.businesses[0];
  const mine = ++campSeq;
  const p = await profile(b);
  if (mine !== campSeq) return;
  const lines = () => new Set(ta.value.split(/\r?\n/).map(s => s.trim().toLowerCase()).filter(Boolean));
  paint(el, p, lines, k => {
   const cur = ta.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
   const i = cur.findIndex(s => s.toLowerCase() === k);
   if (i >= 0) cur.splice(i, 1); else cur.push(k);
   ta.value = cur.join('\n');
   ta.dispatchEvent(new Event('input', {bubbles: true}));
  });
  loadVolumes(b, p);
 }

 const sel = $('business-select');
 if (sel) sel.addEventListener('change', () => updateScan());
 const kwIn = $('keyword');
 if (kwIn) kwIn.addEventListener('input', redrawScanChips);
 const camp = $('campaign-keywords');
 if (camp) camp.addEventListener('input', () => { const el = $('kw-suggest-campaign'); if (el && el._redraw) el._redraw(); });
 const locs = $('campaign-locations');
 if (locs) locs.addEventListener('change', updateCampaign);

 // Refresh the suggestions whenever the app reloads its state (sign-in, adding a location, new scan).
 if (typeof refresh === 'function') {
  const origRefresh = refresh;
  refresh = async function () { const r = await origRefresh.apply(this, arguments); updateScan(); return r; };
 }
 if (typeof renderCampaigns === 'function') {
  const origCampaigns = renderCampaigns;
  renderCampaigns = function () { const r = origCampaigns.apply(this, arguments); updateCampaign(); return r; };
 }
 // When the page is reloaded with a session already open, app.js starts its first refresh before this file has loaded,
 // so that refresh cannot be wrapped above. enter() calls selectPlatform once the state has arrived, so hook that too.
 if (typeof selectPlatform === 'function') {
  const origSelect = selectPlatform;
  selectPlatform = function () { const r = origSelect.apply(this, arguments); updateScan(); return r; };
 }
})();

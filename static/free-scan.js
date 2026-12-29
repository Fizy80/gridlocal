// Free live 7x7 Google Maps check. Public page: no sign-in. The result lives at /free-scan#<token> (kept in the address so it can be bookmarked).
(() => {
 const app = document.getElementById('app');
 const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
 const post = (path, body) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(async r => ({ ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) }));
 const track = ev => { try { post('/api/track', { event: ev }); } catch (e) {} };
 let picked = null, lib = null, token = null, seq = 0, timer = null;

 async function mapsLib() {
  if (lib) return lib;
  const cfg = await (await fetch('/api/map-config')).json();
  if (!cfg.key) throw Error('Business search is not connected yet.');
  await new Promise((ok, no) => { window.gridlocalMapsReady = ok; const s = document.createElement('script'); s.src = 'https://maps.googleapis.com/maps/api/js?' + new URLSearchParams({ key: cfg.key, callback: 'gridlocalMapsReady', loading: 'async', libraries: 'places', v: 'weekly' }); s.onerror = () => no(Error('Business search could not load.')); document.head.append(s); });
  lib = await google.maps.importLibrary('places'); return lib;
 }

 async function showForm() {
  const cfg = await fetch('/api/free-scan/config').then(r => r.json()).catch(() => ({}));
  if (!cfg.enabled) {
   app.innerHTML = `<h1>Free local ranking check</h1><div class="card"><p>${cfg.closed_today ? 'Today’s free checks are all used. Please come back tomorrow.' : 'The free check is not open right now.'}</p><p><a href="/">See plans</a></p></div>`;
   return;
  }
  track('view_free_scan');
  app.innerHTML = `<h1>See where you really rank on Google Maps</h1><p class="sub">A free live 7x7 check: 49 spots around your business, real Google Maps results, and who is beating you.</p>
  <form class="card" id="f" autocomplete="off">
   <label for="biz">Your business</label><div class="pick"><input id="biz" placeholder="Start typing your business name and city"><ul id="sug" hidden></ul></div><div class="chosen" id="chosen"></div>
   <label for="kw">What should customers search for?</label><input id="kw" placeholder="e.g. roof repair" maxlength="120" required>
   <label for="em">Email (we send a link to confirm it, then your result)</label><input id="em" type="email" placeholder="you@example.com" required>
   <button id="go" type="submit">Send me the confirmation link</button><div id="msg"></div>
   <p class="note">One free check per email and per network each day. Your email is used to confirm this check, send your result and one follow-up three days later; every email has a stop link. See our <a href="/privacy">privacy policy</a>.</p>
  </form>`;
  const biz = document.getElementById('biz'), sug = document.getElementById('sug');
  biz.addEventListener('input', () => { picked = null; document.getElementById('chosen').textContent = ''; clearTimeout(timer); timer = setTimeout(suggest, 250); });
  document.addEventListener('click', e => { if (!sug.contains(e.target) && e.target !== biz) sug.hidden = true; });
  document.getElementById('f').addEventListener('submit', submit);
 }

 async function suggest() {
  const sug = document.getElementById('sug'), q = document.getElementById('biz').value, mine = ++seq;
  if (q.trim().length < 3) { sug.hidden = true; return; }
  try {
   const { AutocompleteSuggestion, AutocompleteSessionToken } = await mapsLib();
   const { suggestions } = await AutocompleteSuggestion.fetchAutocompleteSuggestions({ input: q, sessionToken: new AutocompleteSessionToken() });
   if (mine !== seq) return;
   sug.replaceChildren();
   suggestions.filter(s => s.placePrediction).slice(0, 5).forEach(s => {
    const p = s.placePrediction, li = document.createElement('li'), b = document.createElement('b'), sp = document.createElement('span');
    b.textContent = p.mainText?.text || p.text.text; sp.textContent = p.secondaryText?.text || ''; li.append(b, sp);
    li.addEventListener('mousedown', async e => {
     e.preventDefault(); sug.hidden = true;
     const place = p.toPlace(); await place.fetchFields({ fields: ['displayName', 'formattedAddress', 'location', 'id'] });
     picked = { name: place.displayName || '', address: place.formattedAddress || '', lat: place.location.lat(), lng: place.location.lng(), place_id: place.id || '' };
     document.getElementById('biz').value = picked.name; document.getElementById('chosen').textContent = '✓ ' + picked.name + (picked.address ? ', ' + picked.address : '');
    });
    sug.append(li);
   });
   sug.hidden = !sug.children.length;
  } catch (e) { sug.hidden = true; document.getElementById('msg').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
 }

 async function submit(e) {
  e.preventDefault();
  const msg = document.getElementById('msg'), go = document.getElementById('go');
  if (!picked) { msg.innerHTML = '<div class="err">Pick your business from the suggestions so we can find it on the map.</div>'; return; }
  go.disabled = true; msg.innerHTML = '';
  const r = await post('/api/free-scan/start', { ...picked, keyword: document.getElementById('kw').value, email: document.getElementById('em').value });
  if (!r.ok) { go.disabled = false; msg.innerHTML = `<div class="err">${esc(r.data.error || 'Something went wrong. Please try again.')}</div>`; return; }
  const f = document.getElementById('f'), em = document.getElementById('em').value;
  f.innerHTML = '<h2 style="margin-top:0">Check your email</h2><p>We sent a confirmation link to <b>' + esc(em) + '</b>. Open it to run your check. This keeps the free checks for real businesses. The link works once and lasts 24 hours.</p><p class="note">Nothing arrived? Look in spam, or <a href="/free-scan">start again</a>.</p>';
 }

 function confirmView(v) {
  app.innerHTML = '<h1>One more step</h1><div class="card"><p>Press the button to run your free live ranking check. It takes about a minute.</p><button id="cf">Run my free check</button><div id="msg"></div></div>';
  document.getElementById('cf').addEventListener('click', async () => {
   const b = document.getElementById('cf'); b.disabled = true;
   const r = await post('/api/free-scan/confirm', { token: v });
   if (!r.ok) { b.disabled = false; document.getElementById('msg').innerHTML = '<div class="err">' + esc(r.data.error || 'Something went wrong. Please try again.') + '</div>'; return; }
   history.replaceState(null, '', '/free-scan#' + r.data.token); token = r.data.token; poll();
  });
 }

 async function stopView(t) {
  await post('/api/free-scan/stop', { token: t });
  app.innerHTML = '<h1>Done</h1><div class="card"><p>You will not get any more emails about this check.</p></div>';
 }

 const color = r => r == null ? '#9aa0a6' : r <= 3 ? '#16a34a' : r <= 10 ? '#eab308' : r <= 20 ? '#f97316' : '#dc2626';
 async function poll() {
  const r = await post('/api/free-scan/' + token + '/advance');
  if (r.status === 404) { app.innerHTML = '<h1>Link not found</h1><div class="card"><p>This result link is not available. <a href="/free-scan">Run a new check</a>.</p></div>'; return; }
  const d = r.data;
  if (!d.complete) {
   const pct = d.total ? Math.round(100 * d.done / d.total) : 0;
   app.innerHTML = `<h1>Checking Google Maps…</h1><div class="card"><p class="sub">${esc(d.business || '')}: “${esc(d.keyword || '')}”</p><div class="bar"><i style="width:${pct}%"></i></div><p>${d.done || 0} of ${d.total || 49} spots checked. This takes about a minute. You can keep this tab open.</p></div>`;
   setTimeout(poll, 1500); return;
  }
  render(d);
 }

 function render(d) {
  const pts = d.points || [], lats = pts.map(p => p.lat), lngs = pts.map(p => p.lng), n = d.size || 7;
  const minLa = Math.min(...lats), maxLa = Math.max(...lats), minLn = Math.min(...lngs), maxLn = Math.max(...lngs);
  const W = 560, pad = 28, step = (W - pad * 2) / Math.max(1, n - 1);
  const dots = pts.map(p => { const x = pad + (maxLn === minLn ? 0 : (p.lng - minLn) / (maxLn - minLn)) * (W - pad * 2), y = pad + (maxLa === minLa ? 0 : (maxLa - p.lat) / (maxLa - minLa)) * (W - pad * 2); const ok = p.status === 'complete'; return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${Math.min(20, step / 2.2).toFixed(1)}" fill="${ok ? color(p.rank) : '#cbd0d6'}"/><text x="${x.toFixed(1)}" y="${(y + 5).toFixed(1)}" text-anchor="middle" font-size="14" font-weight="700" fill="#fff">${ok ? (p.rank == null ? '20+' : p.rank) : '·'}</text>`; }).join('');
  const m = d.metrics || {}, top3 = pts.filter(p => p.rank != null && p.rank <= 3).length, missing = pts.filter(p => p.status === 'complete' && p.rank == null).length;
  const rivals = (d.rivals || []).map(r => `<li><b>${esc(r.name)}</b> is in the top 3 at ${r.spots} of your ${pts.length} spots</li>`).join('');
  app.innerHTML = `<h1>${esc(d.business)}</h1><p class="sub">“${esc(d.keyword)}” on Google Maps · live 7×7 check · ${esc(d.address || '')}</p>
  <div class="card"><div class="stats"><div><small>Top-3 spots</small><b>${top3} of ${pts.length}</b></div><div><small>Average rank</small><b>${m.average == null ? '–' : m.average}</b></div><div><small>Not found</small><b>${missing}</b></div></div></div>
  <div class="card"><svg viewBox="0 0 ${W} ${W}" role="img" aria-label="Rank at each of the ${pts.length} spots">${dots}</svg>
   <div class="legend"><span><i style="background:#16a34a"></i>1-3</span><span><i style="background:#eab308"></i>4-10</span><span><i style="background:#f97316"></i>11-20</span><span><i style="background:#dc2626"></i>21+</span><span><i style="background:#9aa0a6"></i>Not found</span></div></div>
  ${rivals ? `<div class="card"><h3 style="margin-top:0">Who is beating you</h3><ul>${rivals}</ul></div>` : ''}
  <div class="card cta"><h3 style="margin-top:0">Now see exactly what to fix</h3><p>Gridlocal turns this grid into a plan: a competitor X-ray for every weak spot, the suburbs to expand into, and the revenue you are losing. Plus Maps vs AI search side by side.</p><a class="btn" href="/#lp-pricing">See plans</a></div>
  <p class="note">Bookmark this page to come back to your result. Google Maps results change over time and by location.</p>`;
 }

 const h = location.hash.replace('#', ''), q = new URLSearchParams(location.search);
 if (q.get('v')) confirmView(q.get('v'));
 else if (q.get('stop')) stopView(q.get('stop'));
 else if (/^[A-Za-z0-9_-]{10,40}$/.test(h)) { token = h; poll(); } else showForm();
})();

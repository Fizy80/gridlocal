// Free review tools: a direct Google review link generator (no server cost) and a Review Checker (one Maps lookup, limited per network).
(() => {
 const app = document.getElementById('app');
 const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
 const post = (path, body) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(async r => ({ ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) }));
 const track = ev => { try { post('/api/track', { event: ev }); } catch (e) {} };
 let lib = null, picked = null, tab = 'link', checkOn = false, seq = 0, timer = null;

 async function mapsLib() {
  if (lib) return lib;
  const cfg = await (await fetch('/api/map-config')).json();
  if (!cfg.key) throw Error('Business search is not connected yet.');
  await new Promise((ok, no) => { window.gridlocalMapsReady = ok; const s = document.createElement('script'); s.src = 'https://maps.googleapis.com/maps/api/js?' + new URLSearchParams({ key: cfg.key, callback: 'gridlocalMapsReady', loading: 'async', libraries: 'places', v: 'weekly' }); s.onerror = () => no(Error('Business search could not load.')); document.head.append(s); });
  lib = await google.maps.importLibrary('places'); return lib;
 }
 const picker = `<label for="biz">Your business</label><div class="pick"><input id="biz" placeholder="Start typing your business name and city" autocomplete="off"><ul id="sug" hidden></ul></div><div class="chosen" id="chosen">${picked ? '✓ ' + esc(picked.name) : ''}</div>`;

 function shell() {
  app.innerHTML = `<h1>Free Google review tools</h1><p class="sub">Get more Google reviews, and see how your reviews compare with the businesses ranking above you.</p>
  <div class="tabs"><button data-t="link" class="${tab === 'link' ? 'on' : ''}">Review link</button>${checkOn ? `<button data-t="check" class="${tab === 'check' ? 'on' : ''}">Review check</button>` : ''}</div>
  <div class="card" id="body"></div><div id="after"></div>`;
  tab === 'link' ? linkView() : checkView(); wirePicker();
 }

 function linkView() {
  document.getElementById('body').innerHTML = `<p style="margin-top:0">Pick your business and get a link that opens the Google review box directly. Send it by text or email, print it, or put it on a card.</p>${picker}<div id="out"></div>`;
  if (picked) showLink();
 }
 function showLink() {
  const link = 'https://search.google.com/local/writereview?placeid=' + encodeURIComponent(picked.place_id);
  const n = esc(picked.name);
  document.getElementById('out').innerHTML = `<label>Your review link</label><div class="linkbox"><input id="lnk" readonly value="${esc(link)}"><button id="cp" style="margin:0">Copy</button></div>
  <label>Message you can send</label><textarea id="msg" rows="4" readonly>Hi! Thanks for choosing ${n}. If we did a good job, would you leave us a quick Google review? It takes 30 seconds and helps a lot: ${link}</textarea><button id="cpm">Copy message</button>
  <p class="note">Tip: ask right after the job is done, and ask every happy customer. Do not offer rewards for reviews; Google does not allow it.</p>`;
  track('review_link_made');
 }

 function checkView() {
  document.getElementById('body').innerHTML = `<p style="margin-top:0">See your rating and review count next to the top businesses for a search your customers use.</p>${picker}<label for="kw">Search customers use</label><input id="kw" maxlength="120" placeholder="e.g. roof repair"><button id="go">Check my reviews</button><div id="out"></div><p class="note">Free, no signup. A few checks per network each day.</p>`;
 }
 async function runCheck() {
  const out = document.getElementById('out'), go = document.getElementById('go'), kw = document.getElementById('kw').value;
  if (!picked) { out.innerHTML = '<div class="err">Pick your business from the suggestions first.</div>'; return; }
  go.disabled = true; out.innerHTML = '<p class="note">Checking Google Maps…</p>';
  const r = await post('/api/review-check', { ...picked, keyword: kw });
  go.disabled = false;
  if (!r.ok) { out.innerHTML = `<div class="err">${esc(r.data.error || 'Something went wrong. Please try again.')}</div>`; return; }
  const d = r.data, rows = [];
  (d.rivals || []).forEach(x => rows.push(`<tr><td>#${x.rank}</td><td>${esc(x.name)}</td><td>${x.rating == null ? '–' : x.rating}</td><td>${x.reviews == null ? '–' : x.reviews}</td></tr>`));
  const me = d.found ? `<tr class="me"><td>#${d.rank}</td><td>${esc(d.business)} (you)</td><td>${d.rating == null ? '–' : d.rating}</td><td>${d.reviews == null ? '–' : d.reviews}</td></tr>` : '';
  const gap = d.found && d.reviews_to_match != null ? (d.reviews_to_match > 0 ? `<p><span class="big">${d.reviews_to_match}</span> more reviews would match the typical top-3 business for this search.</p>` : '<p><b>You already have at least as many reviews as the typical top-3 business.</b> Keep the reviews coming.</p>') : '';
  out.innerHTML = `<h3>${esc(d.keyword)}</h3>${d.found ? '' : '<div class="err">Your business did not appear in the results for this search, so we cannot show its rating. Try a broader search, or the category name.</div>'}${gap}<table><tr><th>Rank</th><th>Business</th><th>Rating</th><th>Reviews</th></tr>${me}${rows.join('')}</table>`;
  document.getElementById('after').innerHTML = '<div class="card cta"><h3 style="margin-top:0">Reviews are one reason. Rankings are the rest.</h3><p>See exactly where you rank spot by spot, and what to fix first.</p><a class="btn" href="/free-scan">Free 7×7 ranking check</a> <a class="btn" href="/#lp-pricing" style="background:#fff;color:#15171a">See plans</a></div>';
 }

 function wirePicker() {
  const biz = document.getElementById('biz'); if (!biz) return;
  biz.addEventListener('input', () => { picked = null; document.getElementById('chosen').textContent = ''; clearTimeout(timer); timer = setTimeout(suggest, 250); });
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
     if (tab === 'link') showLink();
    });
    sug.append(li);
   });
   sug.hidden = !sug.children.length;
  } catch (e) { sug.hidden = true; const o = document.getElementById('out'); if (o) o.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
 }
 app.addEventListener('click', async e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.t) { tab = t.dataset.t; shell(); return; }
  if (t.id === 'cp' || t.id === 'cpm') { const el = document.getElementById(t.id === 'cp' ? 'lnk' : 'msg'); try { await navigator.clipboard.writeText(el.value); t.textContent = 'Copied'; } catch (_) { el.select(); } return; }
  if (t.id === 'go') runCheck();
 });
 track('view_review_tools');
 fetch('/api/review-check/config').then(r => r.json()).catch(() => ({})).then(c => { checkOn = !!c.enabled; if (location.hash === '#check' && checkOn) tab = 'check'; shell(); });
})();

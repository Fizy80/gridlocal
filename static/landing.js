// Public homepage: shown to anyone who is not signed in. It shows what Gridlocal does, then plans and pricing;
// picking a plan opens the sign-up form with that plan remembered, and Stripe checkout follows sign-up.
(() => {
 const $ = id => document.getElementById(id);
 const E = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
 const money = n => '$' + Number(n).toFixed(2);
 const KEY = 'gl_plan';
 const chosen = () => { try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (_) { return null; } };
 let cfg = null, interval = 'monthly', landing = true;

 // A fictional sample scan: rank at each point of a 7 x 7 grid, strongest near the business at the centre.
 const GRID = [
  [9, 6, 4, 3, 4, 6, 11], [6, 4, 3, 2, 3, 4, 7], [5, 3, 2, 1, 2, 3, 5], [4, 2, 1, 1, 1, 2, 4],
  [5, 3, 2, 1, 2, 3, 6], [8, 5, 3, 2, 3, 5, 9], [15, 9, 6, 4, 6, 10, 22]];
 const cls = r => r <= 3 ? 'lp-g' : r <= 7 ? 'lp-l' : r <= 10 ? 'lp-y' : r <= 20 ? 'lp-o' : 'lp-r';
 const cells = GRID.flatMap((row, y) => row.map((r, x) => `<i class="${cls(r)}${x === 3 && y === 3 ? ' me' : ''}">${r > 20 ? '20+' : r}</i>`)).join('');
 const all = GRID.flat(), avg = (all.reduce((a, b) => a + b, 0) / all.length).toFixed(1), top3 = Math.round(100 * all.filter(r => r <= 3).length / all.length);

 const AIMASK = { ai_mode: (r, x, y) => (r <= 4 || (r <= 6 && (x + y) % 2 === 0)) && (x * 5 + y * 3) % 7 !== 0, ai_overviews: (r, x, y) => (r <= 3 || (r <= 5 && (x * 2 + y) % 3 === 0)) && (x * 3 + y * 2) % 6 !== 1 };
 const aiNamed = k => GRID.flatMap((row, y) => row.map((r, x) => AIMASK[k](r, x, y))).filter(Boolean).length;
 const BEFORE = GRID.flat().map(r => Math.min(22, Math.round(r * 1.6 + 1))), AFTER = GRID.flat();
 const stat = g => [(g.reduce((a, b) => a + b, 0) / g.length).toFixed(1), Math.round(100 * g.filter(r => r <= 3).length / g.length)];
 const [bAvg, bTop] = stat(BEFORE), [aAvg, aTop] = stat(AFTER), better = BEFORE.filter((v, i) => AFTER[i] < v).length;
 // Interactive Grid-to-Action sample: each spot maps to a made-up area and a checklist.
 const AREAS = [['Northgate', 'Northwest'], ['Northgate', 'Northside'], ['Northgate', 'Northeast'], ['Westgate', 'Westside'], ['Central', 'Centre'], ['Eastgate', 'Eastside'], ['Southgate', 'Southwest'], ['Southgate', 'Southside'], ['Eastgate', 'Southeast']];
 function gtaAct(x, y) {
  const r = GRID[y][x], zx = x < 2 ? 0 : x > 4 ? 2 : 1, zy = y < 2 ? 0 : y > 4 ? 2 : 1, area = AREAS[zy * 3 + zx][0];
  const homes = (1000 + ((x * 7 + y * 13) % 9) * 380).toLocaleString('en-US');
  if (r <= 3) return `<div class="gta-task"><b>${area} · rank ${r}</b> <span class="lp-tag" style="background:#d8f3e5;color:#16623f">Winning</span><ul><li>Keep reviews coming in here</li><li>Watch for a rival closing the gap</li></ul></div>`;
  const high = r > 10;
  const tasks = [`Publish a service page for ${area}`, 'Link it from your home page and Maps profile', `Ask 5 ${area} customers for reviews`];
  if (r > 7) tasks.push(r > 15 ? 'Match phone and hours on your site and Google' : 'Add 20 photos from jobs in the area');
  return `<div class="gta-task"><b>${area} · rank ${r > 20 ? '20+' : r} · ${homes} homes</b> <span class="lp-tag"${high ? '' : ' style="background:#e9e6df;color:#444"'}>${high ? 'High priority' : 'Medium'}</span><ul>${tasks.map(t => `<li>${t}</li>`).join('')}</ul></div>`;
 }
 // Sample generator for the "try it" demo: deterministic from the typed text, strongest near the centre. Runs in the browser, costs nothing.
 const seedOf = str => { let h = 2166136261; for (const ch of str.toLowerCase()) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
 const rng = seed => () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
 function sampleScan(name, kw, n) {
  const r = rng(seedOf(name + '|' + kw)), mid = (n - 1) / 2, strength = 0.8 + r() * 0.7, grid = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
   const d = Math.hypot(x - mid, y - mid) / mid;   // 0 at the centre, about 1.4 in the corners
   grid.push(Math.max(1, Math.round(1 + d * d * 8 / strength + (r() - 0.5) * 3.2)));
  }
  return grid;
 }

 function renderTry() {
  if (typeof $('lp-try-name').value === 'string' && $('lp-try-name').dataset.touched) sessionStorage.setItem('gl_biz', $('lp-try-name').value.trim().slice(0, 60));
  const name = ($('lp-try-name').value || 'Your business').trim().slice(0, 60), kw = ($('lp-try-kw').value || 'near me').trim().slice(0, 60), n = Number($('lp-try-size').value) || 7;
  const g = sampleScan(name, kw, n), top = Math.round(100 * g.filter(v => v <= 3).length / g.length), a = (g.reduce((p, q) => p + q, 0) / g.length).toFixed(1);
  const rate = (cfg && cfg.credit_rates && cfg.credit_rates.google_maps) || 2;
  $('lp-try-out').innerHTML = `<span class="eyebrow">Sample scan</span><h3 style="margin-top:6px">${E(name)} · “${E(kw)}”</h3>
   <div class="lp-map" style="grid-template-columns:repeat(${n},1fr);gap:${n > 7 ? 5 : 8}px">${g.map((v, i) => `<i class="${cls(v)}${i === (g.length - 1) / 2 ? ' me' : ''}" style="${n > 7 ? 'font-size:10px' : ''}">${v > 20 ? '20+' : v}</i>`).join('')}</div>
   <div class="lp-cap"><span>Average rank ${a} · Top 3 at ${top}% of points</span><span>${g.length} points · ${g.length * rate} credits</span></div>
   <p class="lp-fine" style="margin:10px 0 12px">Sample data made up from what you typed. Choose a plan to scan your real business.</p>
   <button class="primary" data-lp="start" type="button">Choose a plan, scan my business</button>`;
 }
 const root = document.createElement('div');
 root.id = 'landing'; root.hidden = true;
 root.innerHTML = `
 <header class="lp-nav"><div class="lp-wrap"><a class="brand" href="/"><span class="logo">◉</span><span>gridlocal<span class="brand-dot">.</span></span></a>
  <nav><a href="#lp-gta">Grid-to-Action</a><a href="#lp-aisample">AI search</a><a href="#lp-how">How it works</a><a href="#lp-features">Features</a><a href="#lp-pricing">Pricing</a><a href="#lp-faq">FAQ</a></nav>
  <div class="lp-actions"><button class="secondary" data-lp="signin">Sign in</button><button class="primary" data-lp="start">Get started</button></div></div></header>
 <section class="lp-hero"><div class="lp-wrap"><div>
  <span class="eyebrow">Grid-to-Action local SEO</span>
  <h1>Don't just see the gaps. <em>Close them.</em></h1>
  <p class="lead">Gridlocal scans your Google Maps, Apple Maps and Google AI rankings from a grid of points around your business. Then it turns every weak spot into a clear next step: which area to expand into, why a rival is ahead, and what to fix first.</p>
  <div class="lp-cta"><button class="primary" data-lp="start">Choose a plan</button></div>
  <form id="lp-hero-form" class="lp-tryform lp-hero-try"><label>Your business<input id="lp-hero-name" maxlength="60" placeholder="Maple Street Plumbing" autocomplete="off"></label><label>Search customers use<input id="lp-hero-kw" maxlength="60" placeholder="plumber near me" autocomplete="off"></label><button class="primary" type="submit">See it on my business</button></form>
  <p class="lp-fine">Free sample scan, no sign-up. Sample data made up from what you type.</p>
  <p class="lp-fine" id="lp-from">Plans billed monthly or annually. All prices in USD.</p></div>
  <div class="lp-card" id="lp-hero-card" aria-label="Sample ranking heatmap"><span class="eyebrow">Sample scan</span><h3 style="margin-top:6px">“dentist near me” · 7 × 7 grid</h3>
   <div class="lp-map">${cells}</div>
   <div class="lp-cap"><span>Fictional business, sample data</span><span>Average rank ${avg} · Top 3 at ${top3}% of points</span></div>
   <div class="lp-legend"><span style="--c:#3fcf8e">1–3</span><span style="--c:#a8d94a">4–7</span><span style="--c:#f6cf4d">8–10</span><span style="--c:#ff9a4d">11–20</span><span style="--c:#ef6a5e">21+ / not found</span></div></div></div></section>
 <section class="lp-strip"><div class="lp-wrap"><div class="lp-chips" id="lp-platforms"></div></div></section>

 <section class="lp-sec" id="lp-gta"><div class="lp-wrap"><span class="eyebrow">Grid-to-Action</span><h2>From a red spot on the map to a job on your checklist</h2>
  <p class="lp-sub">Most rank trackers stop at the heatmap. Gridlocal goes on to tell you what to do about it. Here is how one weak spot becomes a plan. Fictional business, sample data.</p>
  <div class="gta-flow">
   <div class="lp-card gta-col"><span class="gta-n">1 · See it</span><h3>The grid shows where you lose</h3>
    <div class="lp-map gta-mini">${GRID.flatMap((row, y) => row.map((r, x) => `<i role="button" tabindex="0" data-gx="${x}" data-gy="${y}" class="${cls(r)}${x === 6 && y === 6 ? ' gta-hot sel' : ''}">${r > 20 ? '20+' : r}</i>`)).join('')}</div>
    <p class="lp-fine"><b>Click any spot.</b> Strong in the middle, weak toward the edges. The edges are where the next customers are.</p></div>
   <div class="gta-arrow" aria-hidden="true">→</div>
   <div class="lp-card gta-col"><span class="gta-n">2 · Understand it</span><h3>Why is a rival ahead there?</h3>
    <table class="gta-tbl"><tr><th></th><th>You</th><th>#1 there</th></tr><tr><td>Reviews</td><td>86</td><td><b>214</b></td></tr><tr><td>Rating</td><td>4.6</td><td>4.8</td></tr><tr><td>Photos</td><td>12</td><td><b>96</b></td></tr><tr><td>Keyword in name</td><td>No</td><td>Yes</td></tr><tr><td>Page they send to</td><td>Home</td><td><b>Local page</b></td></tr></table>
    <p class="lp-fine">Competitor X-ray compares you to the top 3 at any spot and says what is different in plain English.</p></div>
   <div class="gta-arrow" aria-hidden="true">→</div>
   <div class="lp-card gta-col"><span class="gta-n">3 · Act on it</span><h3 id="gta-title">Your radius-expansion plan</h3>
    <div id="gta-act"></div>
    <p class="lp-fine">Areas are ranked by how many homes and people live there, so you start where it pays most.</p></div></div>
  <div class="gta-more"><div><b>Homes reached</b><span>How many homes you show up for in the top 3, and where the biggest untapped areas are.</span></div><div><b>Revenue-lost meter</b><span>Turns missed spots into an estimated dollar figure from your own job value.</span></div><div><b>Profile consistency</b><span>Alerts you when your phone, address or hours stop matching your website.</span></div><div><b>Client-ready reports</b><span>White-label report links with change since last report, in your branding.</span></div></div>
  <p class="lp-fine" style="margin-top:14px">Grid-to-Action tools are part of the Agency plan, free to use with no extra credits. Every plan includes the grid scans and heatmaps.</p>
  <div class="lp-cta" style="margin-top:14px"><button class="primary" data-lp="start">Choose a plan</button></div></div></section>

 <section class="lp-sec alt" id="lp-ba"><div class="lp-wrap"><span class="eyebrow">What your client sees</span><h2>Before and after, in one report</h2>
  <p class="lp-sub">Each client report shows the change since the last one, so the work you do is easy to see. Fictional business, sample data.</p>
  <div class="gta-ba">
   <div class="lp-card"><span class="gta-n">Before · January</span><div class="lp-map gta-mini">${BEFORE.map(v => `<i class="${cls(v)}">${v > 20 ? '20+' : v}</i>`).join('')}</div><div class="lp-stats"><div><span>Average rank</span><strong>${bAvg}</strong></div><div><span>Top 3 coverage</span><strong>${bTop}%</strong></div></div></div>
   <div class="gta-arrow" aria-hidden="true">→</div>
   <div class="lp-card"><span class="gta-n">After · 90 days of actions</span><div class="lp-map gta-mini">${AFTER.map(v => `<i class="${cls(v)}">${v > 20 ? '20+' : v}</i>`).join('')}</div><div class="lp-stats"><div><span>Average rank</span><strong>${aAvg}</strong></div><div><span>Top 3 coverage</span><strong>${aTop}%</strong></div></div></div></div>
  <div class="lp-card" style="margin-top:14px"><span class="eyebrow">What changed</span><p style="margin:6px 0 0">Improved in ${better} of 49 spots. Average rank moved from ${bAvg} to ${aAvg}, and top-3 coverage rose from ${bTop}% to ${aTop}%. Biggest gains came in the outer areas where new location pages and reviews were added.</p></div></div></section>
 <section class="lp-sec" id="lp-try"><div class="lp-wrap"><div class="lp-grid2"><div><span class="eyebrow">Try it now</span><h2>See a sample scan for your business</h2>
  <p class="lp-sub">Type your business and a search your customers use. This shows what a Gridlocal scan looks like. It is a sample, not your real ranking.</p>
  <form id="lp-try-form" class="lp-tryform"><label>Business name<input id="lp-try-name" maxlength="60" value="Maple Street Plumbing" autocomplete="off"></label><label>Search keyword<input id="lp-try-kw" maxlength="60" value="plumber near me" autocomplete="off"></label><label>Grid size<select id="lp-try-size"><option value="5">5 × 5</option><option value="7" selected>7 × 7</option><option value="9">9 × 9</option></select></label><button class="primary" type="submit">Show sample scan ↗</button></form></div>
  <div class="lp-card" id="lp-try-out" aria-live="polite"></div></div></div></section>
 <section class="lp-sec alt" id="lp-how"><div class="lp-wrap"><span class="eyebrow">How it works</span><h2>From a business name to a plan of action</h2>
  <div class="lp-grid3" style="margin-top:22px">
   <div class="lp-card lp-step"><b>1</b><h3>Add your business</h3><p>Search for it the way you would on Google Maps. We fill in the address and link the listing for you.</p></div>
   <div class="lp-card lp-step"><b>2</b><h3>Run a grid scan</h3><p>Pick a keyword, a grid from 3 × 3 to 11 × 11 and a radius. We check your ranking at every point, on the platform you choose.</p></div>
   <div class="lp-card lp-step"><b>3</b><h3>Turn gaps into actions</h3><p>Read the heatmap, open any point to see who outranks you and why, then follow the plan: which areas to expand into and what to fix first.</p></div></div></div></section>
 <section class="lp-sec alt" id="lp-features"><div class="lp-wrap"><div class="lp-grid2"><div><span class="eyebrow">What you get</span><h2>Reports you can act on</h2>
  <p class="lp-sub">Every scan becomes a heatmap and a report. This is a sample, so you know what to expect before you sign up.</p>
  <ul class="lp-list"><li>Color-coded ranking heatmap on a real map</li><li>Grid-to-Action: competitor X-ray, radius-expansion plan and homes reached (Agency plan)</li><li>Point insights: click any point to see the businesses ranking around you</li><li>Average rank, top-3 coverage and points found for every scan</li><li>Scan history with trends, plus top competitors across scans</li><li>Campaigns: many locations and keywords in one run</li><li>CSV export of any scan</li><li>Saved scan spots, address search and drag-to-move scan center</li></ul></div>
  <div class="lp-card"><span class="eyebrow">Sample report</span><h3 style="margin-top:6px">Juniper Dental · dentist near me</h3>
   <div class="lp-stats"><div><span>Average rank</span><strong>${avg}</strong></div><div><span>Top 3 coverage</span><strong>${top3}%</strong></div><div><span>Points found</span><strong>49 / 49</strong></div><div><span>Coverage</span><strong>3.6 km</strong></div></div>
   <div class="lp-bars"><div><span>Rank 1–3</span><i class="lp-g" style="width:${top3}%"></i>${top3}%</div><div><span>Rank 4–7</span><i class="lp-l" style="width:${Math.round(100 * all.filter(r => r > 3 && r <= 7).length / 49)}%"></i></div><div><span>Rank 8–10</span><i class="lp-y" style="width:${Math.round(100 * all.filter(r => r > 7 && r <= 10).length / 49)}%"></i></div><div><span>Rank 11+</span><i class="lp-o" style="width:${Math.round(100 * all.filter(r => r > 10).length / 49)}%"></i></div></div>
   <div class="lp-stats" style="margin-top:12px"><div><span>AI visibility · AI Mode</span><strong>${aiNamed('ai_mode')} / 49</strong></div><div><span>AI visibility · AI Overviews</span><strong>${aiNamed('ai_overviews')} / 49</strong></div></div><p class="lp-fine" style="margin-top:6px">AI visibility = points where an AI answer names the business.</p>
   <p class="lp-fine" style="margin-top:6px"><b>To get named more:</b> answer the customer question plainly on your page, keep your name, address and phone identical everywhere, and earn mentions on the sites AI answers cite.</p>
   <p class="lp-fine" style="margin-top:12px">Fictional business, sample data.</p></div></div></div></section>

 <section class="lp-sec" id="lp-aisample"><div class="lp-wrap"><span class="eyebrow">AI search, on the same grid</span><h2>Maps and AI search, side by side</h2>
  <p class="lp-sub">The same business, three views. Maps ranks businesses, but AI Mode and AI Overviews write an answer instead of listing them, so Gridlocal checks every grid point for whether your business is named in that answer, and which sources the answer cites. Fictional business, sample data. ChatGPT and Gemini checks are coming soon and are not shown here.</p>
  <form id="ai-form" class="lp-tryform lp-hero-try" style="margin:16px 0 0"><label>Your business<input id="ai-name" maxlength="60" value="Maple Street Plumbing" autocomplete="off"></label><label>Search customers use<input id="ai-kw" maxlength="60" value="emergency plumber near me" autocomplete="off"></label><label>Your city (optional)<input id="ai-city" maxlength="40" placeholder="Toronto" autocomplete="off"></label><button class="primary" type="submit">Update the samples</button></form>
  <div class="gta-tabs" role="tablist"><button type="button" class="on" data-ai="maps" role="tab">Google Maps</button><button type="button" data-ai="ai_mode" role="tab">Google AI Mode</button><button type="button" data-ai="ai_overviews" role="tab">Google AI Overviews</button></div>
  <div class="gta-ai"><div class="lp-card"><span class="gta-n" id="ai-cap">AI Mode · “emergency plumber near me”</span><div class="lp-map gta-mini" id="ai-grid"></div><div class="lp-legend" id="ai-legend"></div><p class="lp-fine"><b>Click any point</b> to see what Google showed there.</p></div>
   <div class="lp-card" id="ai-answer" aria-live="polite"></div></div>
  <div id="ai-gap"></div>
  <div class="lp-card gta-explain"><b>Named vs cited: what the AI checks mean</b><p><b>Named</b> means the AI answer mentions your business, either in the answer text or in the titles of the sources it shows. <b>Cited</b> means the answer links to a website as a source. Gridlocal marks every point as named or not and lists the sources the answer cites, so you can see whether your own site is among them. Being named in an answer is not the same as ranking first, which is why AI points show a check mark and not a rank.</p></div></div></section>
 <section class="lp-sec" id="lp-ai"><div class="lp-wrap"><div class="lp-grid2"><div class="lp-card"><span class="eyebrow">Beyond the map pack</span><h3 style="margin-top:6px">Track AI search too</h3><p>People now ask AI for local recommendations. Gridlocal scans Google AI Mode and AI Overviews on the same grid, so you can see whether you are being recommended there, not just listed. ChatGPT and Gemini checks are coming soon.</p></div>
  <div class="lp-card"><span class="eyebrow">Credits, not surprises</span><h3 style="margin-top:6px">See the cost before every scan</h3><p>Each plan includes monthly credits. The cost of a scan is shown before you run it, and you can buy extra credit packs any time without changing plan. Bought credits never expire.</p></div></div></div></section>
 <section class="lp-sec alt" id="lp-pricing"><div class="lp-wrap"><span class="eyebrow">Pricing</span><h2>Pick a plan to get started</h2><p class="lp-sub">Choose a plan, create your account, then pay securely with Stripe. All prices in US dollars (USD).</p>
  <div class="lp-toggle" role="group" aria-label="Billing period"><button data-int="monthly" class="on">Monthly</button><button data-int="annual">Annual · save 20%</button></div>
  <div class="lp-plans" id="lp-plans"><p class="muted">Loading plans…</p></div>
  <div class="lp-card" id="lp-perclient" style="margin-top:22px"><span class="eyebrow">For agencies</span><h3 style="margin:6px 0 4px">What does each client cost you?</h3><p class="lp-fine" style="margin:0 0 10px">Agencies think in clients, not credits. Enter yours and see the plan that covers them and the real price per client.</p>
   <div class="lp-tryform" style="display:flex;gap:12px;flex-wrap:wrap"><label>Clients<input id="pc-clients" type="number" min="1" max="500" value="10" style="width:90px"></label><label>Scans per client each month<select id="pc-freq"><option value="1">Monthly (1)</option><option value="2">Twice a month (2)</option><option value="4" selected>Weekly (4)</option><option value="30">Daily (30)</option></select></label><label>Grid<select id="pc-size"><option value="5">5 × 5</option><option value="7" selected>7 × 7</option><option value="9">9 × 9</option></select></label></div>
   <p id="pc-out" style="margin:12px 0 0;font-weight:600"></p></div>
  <p class="lp-fine" style="margin-top:14px" id="lp-rates"></p></div></section>
 <section class="lp-sec" id="lp-faq"><div class="lp-wrap lp-faq" style="max-width:820px"><span class="eyebrow">Questions</span><h2>Good to know</h2>
  <details><summary>What is a credit?</summary><p id="lp-credit-faq">Credits pay for scan points. Each grid point you scan uses credits, and the exact cost is shown before you run a scan.</p></details>
  <details><summary>Is there a free plan?</summary><p>No, every plan is paid, and you pay securely with Stripe right after creating your account. You can look around first with the sample scan on this page, no card needed.</p></details>
  <details><summary>Can I change or cancel my plan?</summary><p>Yes. Upgrade, switch between monthly and annual billing, or manage your subscription from the billing portal at any time.</p></details>
  <details><summary>Is the scan data real?</summary><p id="lp-real-faq">The sample scans on this page are clearly labeled as made-up data.</p></details>
  <details><summary>Which platforms can I scan?</summary><p>Google Maps, Apple Maps, Google AI Mode and Google AI Overviews. ChatGPT and Gemini are coming soon.</p></details>
  <details><summary>How is annual billing priced?</summary><p>Annual plans cost 20% less than paying monthly. Credits are still added every month.</p></details></div></section>
 <section class="lp-wrap"><div class="lp-final"><h2>Know where you stand in every neighborhood</h2><p>Pick a plan and your workspace is ready in a minute.</p><div class="lp-cta" style="justify-content:center"><button class="primary" style="background:var(--orange)" data-lp="start">Choose a plan</button><button class="secondary" data-lp="signin">Sign in</button></div></div></section>
 <footer class="lp-foot"><div class="lp-wrap">© Gridlocal · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></div></footer>`;
 document.body.prepend(root);
 root.addEventListener('input', e => { if (e.target.id === 'lp-try-name') e.target.dataset.touched = '1'; });
 root.addEventListener('submit', e => { if (e.target.id === 'lp-try-form') { e.preventDefault(); renderTry(); } });
 root.addEventListener('change', e => { if (e.target.id === 'lp-try-size') renderTry(); });
 renderTry();

 const track = ev => { try { fetch('/api/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event: ev }), keepalive: true }); } catch (_) {} };
 const seen = {};
 const once = ev => { if (!seen[ev]) { seen[ev] = 1; track(ev); } };
 once('view_landing');
 { const cta = root.querySelector('.lp-hero .lp-cta'); if (cta && !root.querySelector('#lp-review-link')) cta.insertAdjacentHTML('beforeend', '<a id="lp-review-link" class="secondary" href="/review-tools" style="margin-left:10px;align-self:center;font-weight:700">Free Google review link</a>'); }
 fetch('/api/free-scan/config').then(r => r.json()).then(c => { const cta = c && c.enabled && root.querySelector('.lp-hero .lp-cta'); if (cta && !root.querySelector('#lp-free-link')) cta.insertAdjacentHTML('beforeend', '<a id="lp-free-link" class="secondary" href="/free-scan" style="margin-left:10px;align-self:center;font-weight:700">Or try a free live check</a>'); }).catch(() => {});
 if ('IntersectionObserver' in window) { const io = new IntersectionObserver(es => es.forEach(en => { if (en.isIntersecting) { once(en.target.id === 'lp-gta' ? 'view_gta' : 'view_before_after'); io.unobserve(en.target); } }), { threshold: 0.3 }); ['lp-gta', 'lp-ba'].forEach(id => { const n = $(id); if (n) io.observe(n); }); }
 root.addEventListener('submit', e => {
  if (e.target.id !== 'lp-hero-form') return; e.preventDefault(); once('hero_try');
  if ($('lp-hero-name').value.trim()) sessionStorage.setItem('gl_biz', $('lp-hero-name').value.trim().slice(0, 60));
  const name = ($('lp-hero-name').value || 'Your business').trim().slice(0, 60), kw = ($('lp-hero-kw').value || 'near me').trim().slice(0, 60), g = sampleScan(name, kw, 7);
  const top = Math.round(100 * g.filter(v => v <= 3).length / g.length), a = (g.reduce((p, q) => p + q, 0) / g.length).toFixed(1);
  const weak = g.filter(v => v > 10).length;
  $('lp-hero-card').innerHTML = `<span class="eyebrow">Sample scan</span><h3 style="margin-top:6px">${E(name)} · “${E(kw)}”</h3><div class="lp-map">${g.map((v, i) => `<i class="${cls(v)}${i === 24 ? ' me' : ''}">${v > 20 ? '20+' : v}</i>`).join('')}</div>
   <div class="lp-cap"><span>Average rank ${a} · Top 3 at ${top}% of points</span><span>${weak} weak spots</span></div>
   <p class="lp-fine" style="margin:10px 0 12px">Each weak spot gets a plan with Grid-to-Action. Sample data, not your real ranking.</p>
   <button class="primary" type="button" data-lp="start">Choose a plan, scan my business</button> <a class="secondary" href="#lp-gta" style="padding:10px 14px;border-radius:99px;display:inline-block">See the plan for a weak spot</a>`;
 });
 // AI sample: AI platforms return an answer, not a rank, so each point is either named in the answer or not.
 let aiName = 'Maple Street Plumbing', aiKw = 'emergency plumber near me', aiCity = '';
 const inCity = () => aiCity ? ` in ${E(aiCity)}` : '';
 const AI = {
  ai_mode: { label: 'AI Mode', mask: AIMASK.ai_mode,
   answer: m => m ? `For “${E(aiKw)}”${inCity()}, these local businesses come up now: <mark>${E(aiName)}</mark> (open now, rated 4.8), Local rival A and Local rival B. Check availability and reviews before you call.` : `For “${E(aiKw)}”${inCity()}, a few local options are Local rival A, Local rival B and Local rival C. Check availability and reviews before you call.`,
   sources: m => m ? ['yourwebsite.example', 'rival-a.example', 'localreviews.example'] : ['rival-a.example', 'rival-b.example', 'localreviews.example'] },
  ai_overviews: { label: 'AI Overviews', mask: AIMASK.ai_overviews,
   answer: m => m ? `Google’s summary for “${E(aiKw)}”${inCity()}: prices and availability vary by job. <mark>${E(aiName)}</mark> publishes clear pricing and service areas, which makes it easy to compare.` : `Google’s summary for “${E(aiKw)}”${inCity()}: prices and availability vary by job and time of day, so compare two or three local providers.`,
   sources: m => m ? ['yourwebsite.example', 'homeadvice.example'] : ['homeadvice.example', 'costguide.example'] }
 };
 let aiKey = 'maps', aiSel = [3, 3];
 function gapHtml() {
  const [x, y] = aiSel, r = GRID[y][x], parts = ['ai_mode', 'ai_overviews'].map(k => ({ k, named: AIMASK[k](r, x, y), gap: GRID.flatMap((row, yy) => row.map((v, xx) => v <= 3 && !AIMASK[k](v, xx, yy))).filter(Boolean).length }));
  const rk = r > 20 ? '20+' : '#' + r, say = p => p.named ? `named in ${AI[p.k].label}` : `not named in ${AI[p.k].label}`;
  return `<div class="lp-card gta-gap"><b>Maps vs AI gap</b><p>At the selected point you rank <b>${rk}</b> on Maps, ${say(parts[0])} and ${say(parts[1])}. Across the grid, ${parts[0].gap} points are top 3 on Maps but not named in AI Mode, and ${parts[1].gap} in AI Overviews. Those are places where a Maps win is not carrying over to AI answers. Sample data.</p></div>`;
 }
  function mapsDraw() {
  const all2 = GRID.flat(), t3 = all2.filter(r => r <= 3).length, [x, y] = aiSel, r = GRID[y][x];
  $('ai-cap').textContent = 'Google Maps · “' + aiKw + '”' + (aiCity ? ' · ' + aiCity : '');
  $('ai-grid').innerHTML = GRID.flatMap((row, yy) => row.map((v, xx) => `<i role="button" tabindex="0" data-ax="${xx}" data-ay="${yy}" class="${cls(v)}${xx === x && yy === y ? ' sel' : ''}">${v > 20 ? '20+' : v}</i>`)).join('');
  $('ai-legend').innerHTML = '<span style="--c:#3fcf8e">Rank 1–3</span><span style="--c:#a8d94a">4–7</span><span style="--c:#f6cf4d">8–10</span><span style="--c:#ef6a5e">11+</span>';
  const rv = i => 'Local rival ' + String.fromCharCode(64 + ((i - 1) % 26) + 1), row = (pos, n) => n === 'YOU' ? `<li value="${pos}"><mark>${E(aiName)}</mark> (you)</li>` : `<li value="${pos}">${n}</li>`;
  let rows = [];
  if (r > 20) { rows = [1, 2, 3].map(i => row(i, rv(i))); rows.push('<li class="lp-fine" style="list-style:none;margin-left:-30px">… 17 more businesses ranked above you …</li>', '<li class="lp-fine" style="list-style:none;margin-left:-30px"><mark>' + E(aiName) + '</mark> is not in the top 20 here</li>'); }
  else { const pos = i => i < r ? rv(i) : i === r ? 'YOU' : rv(i - 1), shown = [], add = i => { if (i >= 1 && i <= 20 && !shown.includes(i)) shown.push(i); }; if (r <= 6) for (let i = 1; i <= r + 2; i++) add(i); else { [1, 2, 3, r - 1, r, r + 1, r + 2].forEach(add); } shown.sort((p, q) => p - q); shown.forEach((i, k) => { if (k && i - shown[k - 1] > 1) rows.push(`<li class="lp-fine" style="list-style:none;margin-left:-30px">… ${i - shown[k - 1] - 1} more …</li>`); rows.push(row(i, pos(i))); }); }
  $('ai-answer').innerHTML = `<span class="eyebrow">Sample map results at this point</span><p class="gta-q">“${E(aiKw)}”${inCity()}</p><ol class="gta-ans" style="margin:0;padding-left:30px">${rows.join('')}</ol><p style="margin:10px 0 4px"><span class="lp-tag"${r <= 3 ? '' : ' style="background:#ef6a5e"'}>You rank ${r > 20 ? '20+' : '#' + r} here</span></p><div class="lp-stats" style="margin-top:12px"><div><span>Top 3 coverage</span><strong>${Math.round(100 * t3 / 49)}%</strong></div><div><span>Average rank</span><strong>${avg}</strong></div></div><p class="lp-fine" style="margin-top:8px">Maps gives a rank at every point. Sample data.</p>`;
 }
 function aiDraw() {
  (aiKey === 'maps' ? mapsDraw : aiDraw2)();
  $('ai-gap').innerHTML = gapHtml();
 }
 function aiDraw2() {
  $('ai-legend').innerHTML = '<span style="--c:#3fcf8e">Named in the answer</span><span style="--c:#ef6a5e">Not named</span>';
  const cfgA = AI[aiKey], named = GRID.flatMap((row, y) => row.map((r, x) => cfgA.mask(r, x, y)));
  $('ai-cap').textContent = cfgA.label + ' · “' + aiKw + '”' + (aiCity ? ' · ' + aiCity : '');
  $('ai-grid').innerHTML = GRID.flatMap((row, y) => row.map((r, x) => { const m = cfgA.mask(r, x, y); return `<i role="button" tabindex="0" data-ax="${x}" data-ay="${y}" class="${m ? 'lp-g' : 'lp-r'}${x === aiSel[0] && y === aiSel[1] ? ' sel' : ''}">${m ? '✓' : '–'}</i>`; })).join('');
  const [x, y] = aiSel, m = named[y * 7 + x], n = named.filter(Boolean).length;
  $('ai-answer').innerHTML = `<span class="eyebrow">Sample answer at this point</span><p class="gta-q">“${E(aiKw)}”</p><div class="gta-ans">${cfgA.answer(m)}</div>
   <p style="margin:10px 0 4px"><span class="lp-tag"${m ? '' : ' style="background:#ef6a5e"'}>${m ? E(aiName) + ' is named here' : E(aiName) + ' is not named here'}</span></p>
   <p class="lp-fine" style="margin:6px 0 2px">Sources cited: ${cfgA.sources(m).map(E).join(', ')}</p>
   <div class="lp-stats" style="margin-top:12px"><div><span>Named at</span><strong>${n} of 49</strong></div><div><span>Coverage</span><strong>${Math.round(100 * n / 49)}%</strong></div></div>
   <p class="lp-fine" style="margin-top:8px">Real scans show the answer text and cited sources for every point, and track them over time. Sample data.</p>`;
 }
 root.addEventListener('submit', e => { if (e.target.id !== 'ai-form') return; e.preventDefault(); aiName = ($('ai-name').value || 'Your business').trim().slice(0, 60); aiKw = ($('ai-kw').value || 'near me').trim().slice(0, 60); aiCity = ($('ai-city').value || '').trim().slice(0, 40); aiDraw(); });
 if ($('ai-grid')) aiDraw();
 root.addEventListener('click', e => { const tb = e.target.closest('[data-ai]'); if (tb) { aiKey = tb.dataset.ai; root.querySelectorAll('[data-ai]').forEach(b => b.classList.toggle('on', b === tb)); aiDraw(); return; } const c = e.target.closest('[data-ax]'); if (c) { aiSel = [+c.dataset.ax, +c.dataset.ay]; aiDraw(); } });
 root.addEventListener('keydown', e => { const c = e.target.closest && e.target.closest('[data-ax]'); if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); aiSel = [+c.dataset.ax, +c.dataset.ay]; aiDraw(); } });
 const gtaShow = c => { root.querySelectorAll('.gta-mini i.sel').forEach(n => n.classList.remove('sel', 'gta-hot')); c.classList.add('sel', 'gta-hot'); $('gta-act').innerHTML = gtaAct(+c.dataset.gx, +c.dataset.gy); };
 if ($('gta-act')) gtaShow(root.querySelector('[data-gx="6"][data-gy="6"]'));
 root.addEventListener('click', e => { const c = e.target.closest('[data-gx]'); if (c) { once('click_gta_spot'); gtaShow(c); } });
 root.addEventListener('input', e => { if (e.target.closest && e.target.closest('#lp-perclient')) perClient(); });
 root.addEventListener('keydown', e => { const c = e.target.closest && e.target.closest('[data-gx]'); if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); gtaShow(c); } });

 function plansHtml() {
  if (!cfg) return '<p class="muted">Plans are unavailable right now. Please refresh.</p>';
  const rate = (cfg.credit_rates && cfg.credit_rates.google_maps) || 2, scan = 49 * rate, ids = Object.keys(cfg.plans);
  const annual = interval === 'annual';
  const card = (id, p, pop) => {
   const price = annual ? p.annual_monthly : p.price;
   return `<div class="lp-card lp-plan${pop ? ' pop' : ''}">${pop ? '<span class="lp-tag">MOST POPULAR</span>' : ''}<h3>${E(p.name)}</h3>
    <div class="price">${price ? money(price) : '$0'}<small> USD / month</small></div>
    <p class="lp-fine">${annual ? `Billed ${money(p.annual_price)} a year` : `or ${money(p.annual_monthly)}/mo billed yearly`}</p>
    <ul class="lp-list"><li>${id === 'agency' ? '<b>Full Grid-to-Action:</b> competitor X-ray, radius plan, homes reached, client reports' : '<b>Grid-to-Action starts here:</b> see every weak spot on the grid (plan tools on Agency)'}</li><li>${p.credits.toLocaleString()} scan credits every month</li><li>About ${Math.floor(p.credits / scan).toLocaleString()} full 7 × 7 map scans</li><li>${p.locations} business location${p.locations > 1 ? 's' : ''}</li><li>Heatmaps, insights, history, CSV export</li>${cfg.real_scans ? '<li>Real ranking data on every scan</li>' : ''}<li>Buy extra credit packs any time</li></ul>
    <button class="${pop ? 'primary' : 'secondary'} full" data-pick="${id}">Choose ${E(p.name)}</button></div>`;
  };
  return ids.map(id => card(id, cfg.plans[id], id === 'growth')).join('');
 }
 function perClient() {
  const out = $('pc-out'); if (!out || !cfg) return;
  const n = Math.max(1, Math.min(500, Math.floor(Number($('pc-clients').value) || 1))), per = Number($('pc-freq').value), size = Number($('pc-size').value);
  const rate = (cfg.credit_rates && cfg.credit_rates.google_maps) || 2, need = n * per * size * size * rate, annual = interval === 'annual';
  const fit = Object.entries(cfg.plans).filter(([, p]) => p.credits >= need && (p.locations || 0) >= n).sort((a, b) => a[1].price - b[1].price)[0];
  if (!fit) { out.textContent = `${n} clients at this pace need ${need.toLocaleString()} credits a month, more than one plan holds. Start with Agency and add credit packs, or scan less often.`; return; }
  const p = fit[1], price = annual ? p.annual_monthly : p.price;
  out.textContent = `${p.name} covers it: ${need.toLocaleString()} of ${p.credits.toLocaleString()} credits a month, ${money(price)} a month, about ${money(price / n)} per client${annual ? ' (billed yearly)' : ''}.`;
 }
 function render() {
  const el = $('lp-plans'); if (el) el.innerHTML = plansHtml();
  perClient();
  root.querySelectorAll('.lp-toggle button').forEach(b => b.classList.toggle('on', b.dataset.int === interval));
  if (cfg) {
   const r = cfg.credit_rates || {};
   renderTry();
   const lo = Math.min(...Object.values(cfg.plans).map(p => p.annual_monthly)); $('lp-from').textContent = `Plans from ${money(lo)} a month when billed annually. All prices in USD.`;
   $('lp-rates').textContent = `Map scans use ${r.google_maps || 2} credits per point, AI scans ${r.ai_mode || 4}. A 7 × 7 map scan has 49 points.`;
   $('lp-real-faq').textContent = cfg.real_scans ? 'Yes. Every plan runs real ranking checks at every grid point. The sample scans on this page are clearly labeled as made-up data.' : 'Right now every scan uses clearly labeled sample data while real-data scanning for customers is being switched on. Plans and credits work the same way.';
   $('lp-credit-faq').textContent = `Credits pay for scan points. A Google Maps or Apple Maps point uses ${r.google_maps || 2} credits and a Google AI point uses ${r.ai_mode || 4}. A 7 × 7 map scan is 49 points, so ${49 * (r.google_maps || 2)} credits, and the exact cost is shown before you run it. Plan credits renew every month.`;
   $('lp-platforms').innerHTML = Object.values(cfg.platforms || {}).map(p => `<span class="lp-chip">${E(p.name)}${p.live ? '' : '<small>COMING SOON</small>'}</span>`).join('');
  }
 }

 // ---- moving between the homepage and the sign-in / sign-up form ----
 function chip() {
  let el = $('plan-chip');
  const form = $('auth-form'); if (!form) return;
  if (!el) { el = document.createElement('div'); el.id = 'plan-chip'; el.className = 'plan-chip'; form.before(el); }
  const c = chosen(), registering = !$('name-label').hidden;
  if (!registering) { el.hidden = true; return; }
  el.hidden = false;
  if (c && cfg && cfg.plans[c.plan]) {
   const p = cfg.plans[c.plan], yr = c.interval === 'annual';
   el.innerHTML = `<span><strong>${E(p.name)} plan</strong> · ${yr ? money(p.annual_price) + ' a year' : money(p.price) + ' a month'}. You will pay securely with Stripe after creating your account.</span><button type="button" data-lp="plans">Change</button>`;
  } else if (cfg) {
   el.innerHTML = `<span><strong>Choose your plan</strong><br><select id="chip-plan" style="margin-top:6px"><option value="">Choose a plan…</option>${Object.entries(cfg.plans).map(([id, p]) => `<option value="${id}">${E(p.name)} · ${money(p.price)} a month</option>`).join('')}</select><select id="chip-int" style="margin-top:6px"><option value="monthly">Billed monthly</option><option value="annual">Billed annually · save 20%</option></select></span>`;
   const sel = $('chip-plan'), it = $('chip-int'), save = () => { if (sel.value) sessionStorage.setItem(KEY, JSON.stringify({ plan: sel.value, interval: it.value })); else sessionStorage.removeItem(KEY); };
   sel.onchange = save; it.onchange = save;
  }
 }
 function showForm(register) {
  landing = false; root.hidden = true; $('auth').hidden = false; window.scrollTo(0, 0);
  const registering = !$('name-label').hidden;
  if (register !== registering) $('auth-toggle').click();
  chip();
  const biz = sessionStorage.getItem('gl_biz'), nm = document.querySelector('#auth-form [name=name]');
  if (register && biz && nm && !nm.value) setTimeout(() => { if (!nm.value) nm.value = biz; }, 0);
 }
 function showLanding(hash) {
  landing = true; $('auth').hidden = true; root.hidden = false;
  if (hash) setTimeout(() => { const t = document.querySelector(hash); if (t) t.scrollIntoView({ behavior: 'smooth' }); }, 30);
  else window.scrollTo(0, 0);
 }
 function pick(plan) {
  sessionStorage.setItem(KEY, JSON.stringify({ plan, interval }));
  showForm(true);
 }
 root.addEventListener('click', e => {
  const b = e.target.closest('[data-lp],[data-pick],[data-int]'); if (!b) return;
  if (b.dataset.pick) once('pick_plan');
  if (b.dataset.int) { interval = b.dataset.int; render(); return; }
  if (b.dataset.pick) return pick(b.dataset.pick);
  const a = b.dataset.lp;
  if (a === 'signin') showForm(false);
  else if (a === 'start') { document.getElementById('lp-pricing').scrollIntoView({ behavior: 'smooth' }); }
 });
 // "Change" in the sign-up form goes back to the pricing section; the brand link goes back to the homepage.
 document.addEventListener('click', e => {
  const b = e.target.closest('#auth [data-lp="plans"]'); if (b) { showLanding('#lp-pricing'); return; }
  const brand = e.target.closest('#auth .brand'); if (brand && !$('shell').hidden === false) { e.preventDefault(); showLanding(); }
 });
 $('auth-toggle').addEventListener('click', () => setTimeout(chip, 0));

 // Show the homepage whenever the app would show the sign-in screen.
 new MutationObserver(() => { if (!$('auth').hidden && landing) { $('auth').hidden = true; root.hidden = false; } }).observe($('auth'), { attributes: true, attributeFilter: ['hidden'] });
 // Whenever the app falls back to the sign-in screen (logout, expired session), the homepage returns.
 const baseShowAuth = window.showAuth;
 window.showAuth = function () { landing = true; return baseShowAuth.apply(this, arguments); };

 // Carry the chosen plan through sign-up (email or Google), then go straight to Stripe Checkout.
 const baseApi = window.api;
 window.api = async function (path, body) {
  const c = chosen();
  if ((path === 'register' || path === 'google') && body && c && !body.plan) body = { ...body, plan: c.plan, interval: c.interval };
  const result = await baseApi.call(this, path, body);
  if ((path === 'register' || path === 'google') && result && result.chosen) {
   sessionStorage.removeItem(KEY);
   try {
    const r = await baseApi.call(this, 'checkout', { kind: 'plan', plan: result.chosen.plan, interval: result.chosen.interval });
    if (r && r.url) location.href = r.url;
   } catch (_) { setTimeout(() => toast('Your account is ready on the Free plan. Pick a plan any time from the Plans page.'), 1500); }
  } else if (path === 'register' || path === 'google') sessionStorage.removeItem(KEY);
  return result;
 };

 fetch('/api/auth-config').then(r => r.json()).then(j => { cfg = j; render(); chip(); }).catch(() => render());
 render();
 // Start state: if the sign-in screen is already showing, swap it for the homepage.
 if (!$('auth').hidden) { $('auth').hidden = true; root.hidden = false; }
 // Direct links: /?signin opens the form.
 if (/[?&]signin\b/.test(location.search)) setTimeout(() => showForm(false), 400);
})();

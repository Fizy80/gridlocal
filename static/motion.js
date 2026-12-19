// Motion layer: sliding nav pill, count-up numbers, pointer glow on cards. Purely cosmetic.
(() => {
 const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

 // Sliding pill behind the active nav button.
 const nav = document.querySelector('nav');
 if (nav) {
  const glider = document.createElement('i'); glider.className = 'nav-glider'; nav.prepend(glider);
  let placed = false;
  const place = () => {
   const a = nav.querySelector('button.active');
   if (!a || !a.offsetWidth) return;
   glider.style.width = a.offsetWidth + 'px'; glider.style.height = a.offsetHeight + 'px';
   glider.style.transform = `translate(${a.offsetLeft}px,${a.offsetTop}px)`;
   if (!placed) { placed = true; requestAnimationFrame(() => requestAnimationFrame(() => glider.classList.add('ready'))); }
  };
  new MutationObserver(place).observe(nav, {subtree: true, attributes: true, attributeFilter: ['class']});
  new ResizeObserver(place).observe(nav);
  addEventListener('resize', place); place();
 }

 // Count numbers up when a value changes. Ignores our own writes.
 const re = /\d+(?:\.\d+)?/g;
 const tween = el => {
  if (reduce || el.textContent === el._w) return;
  const final = el.textContent;
  if (!/\d/.test(final)) { el._w = final; return; }
  cancelAnimationFrame(el._raf);
  const start = performance.now(), dur = 900;
  const step = now => {
   const t = Math.min(1, (now - start) / dur), k = 1 - Math.pow(1 - t, 3);
   const text = t >= 1 ? final : final.replace(re, m => (parseFloat(m) * k).toFixed((m.split('.')[1] || '').length));
   el._w = text; el.textContent = text;
   if (t < 1) el._raf = requestAnimationFrame(step);
  };
  el._raf = requestAnimationFrame(step);
 };
 const mo = new MutationObserver(list => list.forEach(m => {
  const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
  if (el && el.matches('#average,#top3,#found,#coverage')) tween(el);
 }));
 ['average', 'top3', 'found', 'coverage'].forEach(id => { const el = document.getElementById(id); if (el) mo.observe(el, {childList: true, characterData: true}); });
 const report = document.getElementById('post-scan-report');
 if (report) new MutationObserver(list => list.forEach(m => m.addedNodes.forEach(n => {
  if (n.nodeType === 1) n.querySelectorAll('.report-metrics strong,.market-cards strong').forEach(tween);
 }))).observe(report, {childList: true});

 // Soft highlight that follows the pointer across cards.
 if (!reduce) {
  let raf = 0;
  document.addEventListener('pointermove', e => {
   if (raf) return;
   raf = requestAnimationFrame(() => {
    raf = 0;
    const card = e.target.closest && e.target.closest('.stats article,.insight-card,.map-card,.post-scan-block,.business-card,.plan-card,.panel,.control-deck');
    if (!card) return;
    const r = card.getBoundingClientRect();
    card.style.setProperty('--mx', (e.clientX - r.left) + 'px'); card.style.setProperty('--my', (e.clientY - r.top) + 'px');
   });
  }, {passive: true});
 }
})();

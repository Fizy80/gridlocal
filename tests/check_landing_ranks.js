// Checks the homepage "Maps and AI search" sample: for every grid point, the results list must
// put the business at the clicked rank (or show a "not in the top 20" note for 20+), with the
// right number of rivals above it, and the badge and the Maps vs AI card must show the same rank.
// Run: node tests/check_landing_ranks.js   (needs the `playwright` package; serves ./static itself)
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const root = path.join(__dirname, '..', 'static');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, q.url.split('?')[0] === '/' ? 'index.html' : q.url.split('?')[0]);
  fs.readFile(f, (e, d) => { if (e) { s.statusCode = 404; return s.end(); } s.setHeader('content-type', types[path.extname(f)] || 'text/plain'); s.end(d); });
});
(async () => {
  await new Promise(r => srv.listen(0, r));
  const b = await chromium.launch(), p = await b.newPage(), fails = [];
  p.on('pageerror', e => fails.push('page error: ' + e.message));
  await p.goto('http://localhost:' + srv.address().port + '/');
  await p.waitForSelector('#ai-grid i');
  const n = await p.locator('#ai-grid i').count();
  for (let i = 0; i < n; i++) {
    const cell = p.locator('#ai-grid i').nth(i), label = (await cell.textContent()).trim();
    await cell.click();
    const r = await p.evaluate(() => {
      const li = [...document.querySelectorAll('#ai-answer ol li')];
      const you = li.find(l => l.textContent.includes('(you)'));
      return { youPos: you ? you.value : null, rivalsAbove: li.filter(l => l.value > 0 && l.value < (you ? you.value : 0) && l.textContent.startsWith('Local rival')).length,
        text: document.querySelector('#ai-answer').innerText, gap: document.querySelector('#ai-gap').innerText };
    });
    const want = label === '20+' ? null : +label, badge = (r.text.match(/You rank (\S+)/) || [])[1];
    if (want === null) { if (r.youPos !== null || !/not in the top 20/.test(r.text) || badge !== '20+') fails.push(`point ${i} (20+): list wrong`); }
    else {
      if (r.youPos !== want) fails.push(`point ${i}: clicked rank ${want} but list shows you at ${r.youPos}`);
      if (badge !== '#' + want) fails.push(`point ${i}: badge says ${badge}, expected #${want}`);
      if (r.rivalsAbove < Math.min(want - 1, 3)) fails.push(`point ${i}: too few rivals above rank ${want}`);
    }
    if (!r.gap.includes(want === null ? '20+' : '#' + want)) fails.push(`point ${i}: Maps vs AI card rank differs`);
  }
  await b.close(); srv.close();
  if (fails.length) { console.log('FAIL\n' + fails.join('\n')); process.exit(1); }
  console.log(`OK: ${n} grid points, list, badge and gap card all match`);
})();

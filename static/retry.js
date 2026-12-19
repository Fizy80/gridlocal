// "Retry failed points" for the scan on screen: re-runs only the points that failed. Credits are charged only for points that return a result.
(() => {
 function banner() {
  let el = document.getElementById('retry-note');
  if (!el) {
   el = document.createElement('div');
   el.id = 'retry-note';
   el.style.cssText = 'margin:10px 0;padding:10px 14px;border:1px solid #c4452a;background:#fdecea;border-radius:8px;display:flex;gap:12px;align-items:center;flex-wrap:wrap';
   const anchor = document.querySelector('.stats');
   if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(el, anchor);
  }
  return el;
 }
 function failedPoints(s) { return (s?.points || []).filter(p => p.status === 'error'); }
 let shown = '';
 function sync() {
  const s = typeof scan !== 'undefined' ? scan : null;
  const bad = s && s.mode === 'live' && s.status !== 'running' ? failedPoints(s) : [];
  const key = bad.length ? s.id + ':' + bad.length : '';
  if (key === shown) return;
  shown = key;
  const old = document.getElementById('retry-note');
  if (!bad.length) { if (old) old.remove(); return; }
  const el = banner();
  el.innerHTML = '';
  const reasons = [...new Set(bad.map(p => p.error).filter(Boolean))].slice(0, 2).join(' ');
  const text = document.createElement('span');
  text.textContent = bad.length + ' point' + (bad.length === 1 ? '' : 's') + ' failed and ' + (bad.length === 1 ? 'was' : 'were') + ' not charged. ' + reasons;
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'secondary'; btn.id = 'retry-failed'; btn.textContent = 'Retry ' + bad.length + ' failed point' + (bad.length === 1 ? '' : 's');
  el.append(text, btn);
 }
 document.addEventListener('click', async e => {
  const b = e.target.closest && e.target.closest('#retry-failed');
  if (!b || typeof scan === 'undefined' || !scan) return;
  b.disabled = true;
  const id = scan.id;
  try {
   const r = await api('scans/' + id + '/retry', {});
   shown = '';
   await refresh();
   await openScan(id);
   toast('Retrying ' + r.retrying + ' failed point' + (r.retrying === 1 ? '' : 's') + '. You are charged only for points that return a result.');
  } catch (err) { toast(err.message); b.disabled = false; }
 });
 setInterval(sync, 1000);
})();

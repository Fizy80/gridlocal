/* Repeat-scan cache note: the server returns an earlier identical scan (same business, keyword, platform, grid, center, within 24h) for 0 credits. */
(function () {
  let shownFor = null;
  let lastData = null;
  let lastCached = null;

  function banner() {
    let el = document.getElementById('cache-note');
    if (!el) {
      el = document.createElement('div');
      el.id = 'cache-note';
      el.className = 'note';
      el.style.cssText = 'margin:10px 0;padding:10px 14px;border:1px solid #f2c94c;background:#fff8e1;border-radius:8px;display:flex;gap:12px;align-items:center;flex-wrap:wrap';
      const anchor = document.querySelector('.stats');
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(el, anchor);
    }
    return el;
  }

  function clearBanner() {
    const el = document.getElementById('cache-note');
    if (el) el.remove();
    shownFor = null;
  }

  function ago(iso) {
    const mins = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    if (mins < 60) return mins + ' min ago';
    const h = Math.round(mins / 60);
    return h + ' hour' + (h === 1 ? '' : 's') + ' ago';
  }

  function showBanner(id, observed) {
    const el = banner();
    shownFor = id;
    el.innerHTML = '';
    const text = document.createElement('span');
    text.textContent = 'Showing saved results from ' + ago(observed) + '. This exact scan already ran in the last 24 hours, so no credits were used.';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'secondary';
    btn.id = 'cache-fresh';
    btn.textContent = 'Run fresh scan';
    el.append(text, btn);
  }

  function wrap() {
    if (typeof window.api === 'function' && !window.api.__cacheWrapped) {
      const original = window.api;
      const wrapped = async function (path, body) {
        const r = await original.apply(this, arguments);
        if (path === 'scans' && body) {
          lastData = body;
          lastCached = r && r.cached ? r : null;
        }
        return r;
      };
      wrapped.__cacheWrapped = true;
      window.api = wrapped;
    }
    if (typeof window.submitScan === 'function' && !window.submitScan.__cacheWrapped) {
      const original = window.submitScan;
      const wrapped = async function (data) {
        lastCached = null;
        await original.apply(this, arguments);
        if (lastCached) {
          showBanner(lastCached.id, lastCached.observed_at);
          if (typeof window.toast === 'function') window.toast('Showing saved results. No credits used.');
        }
      };
      wrapped.__cacheWrapped = true;
      window.submitScan = wrapped;
    }
    if (typeof window.openScan === 'function' && !window.openScan.__cacheWrapped) {
      const original = window.openScan;
      const wrapped = async function (id) {
        if (id !== shownFor) clearBanner();
        return original.apply(this, arguments);
      };
      wrapped.__cacheWrapped = true;
      window.openScan = wrapped;
    }
  }

  document.addEventListener('click', async function (e) {
    const b = e.target.closest && e.target.closest('#cache-fresh');
    if (!b || !lastData) return;
    b.disabled = true;
    clearBanner();
    try {
      await window.submitScan({ ...lastData, fresh: true });
    } catch (err) {
      if (typeof window.toast === 'function') window.toast(err.message);
    }
  });

  // One line in the confirmation dialog so the free repeat is not a surprise.
  function dialogNote() {
    const summary = document.getElementById('live-summary');
    if (!summary || document.getElementById('cache-dialog-note')) return;
    const p = document.createElement('p');
    p.id = 'cache-dialog-note';
    p.className = 'muted';
    p.textContent = 'If you already ran this exact scan in the last 24 hours, you will get those saved results for 0 credits, with a "Run fresh scan" option.';
    summary.insertAdjacentElement('afterend', p);
  }

  wrap();
  dialogNote();
  window.addEventListener('load', function () { wrap(); dialogNote(); });
})();

// Campaigns page: put "add location" next to the Locations field, with select all / clear and a friendly empty state.
(() => {
 const list = document.getElementById('campaign-locations'); if (!list) return;
 const head = list.previousElementSibling; // the <strong>Locations</strong> label
 const css = document.createElement('style');
 css.textContent = `.loc-head{display:flex;align-items:center;flex-wrap:wrap;gap:6px 14px}
 .loc-head .text-button{padding:4px 0}
 .loc-add{padding:7px 14px!important;border-radius:99px;background:#0d0e0f;color:#fff!important}
 .loc-add:hover{background:#ff6a3d;opacity:1!important}
 .check-list p.loc-empty{margin:0;padding:14px;border:1px dashed rgba(13,14,15,.2);border-radius:14px;font-size:13px;color:var(--muted)}`;
 document.head.append(css);

 const bar = document.createElement('div'); bar.className = 'loc-head';
 head.replaceWith(bar); bar.append(head);
 const mk = (text, cls) => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = text; return b; };
 const add = mk('＋ Add location', 'text-button loc-add'), all = mk('Select all', 'text-button'), none = mk('Clear', 'text-button');
 bar.append(add, all, none);

 const openAdd = () => { window.addedFromSelect = true; window.openBusinessDialog(); }; // stay on Campaigns after saving
 const setAll = on => {
  list.querySelectorAll('input[type=checkbox]').forEach(c => { c.checked = on; });
  document.getElementById('campaign-form').dispatchEvent(new Event('input', { bubbles: true }));
 };
 add.onclick = openAdd; all.onclick = () => setAll(true); none.onclick = () => setAll(false);
 list.addEventListener('click', e => { if (e.target.closest('[data-addloc]')) openAdd(); });

 const tidy = () => {
  const has = list.querySelector('input[type=checkbox]');
  all.hidden = none.hidden = !has;
  const p = list.querySelector(':scope > p');
  if (p && !has && !p.classList.contains('loc-empty')) {
   p.className = 'loc-empty'; p.innerHTML = 'No locations yet, <button type="button" class="text-button" data-addloc>add one</button>';
  }
 };
 new MutationObserver(tidy).observe(list, { childList: true }); tidy();
})();

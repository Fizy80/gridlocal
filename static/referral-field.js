// Sign-up form: a "Referral code" field, pre-filled from the partner link cookie, shown only when creating an account.
(() => {
 const name = document.getElementById('name-label'), ref = document.getElementById('ref-label');
 if (!name || !ref) return;
 const cookie = (document.cookie.match(/(?:^|;\s*)gl_ref=([a-z0-9]+)/i) || [])[1] || '';
 const input = ref.querySelector('input');
 if (cookie) input.value = cookie;
 const sync = () => { ref.hidden = name.hidden; };
 new MutationObserver(sync).observe(name, { attributes: true, attributeFilter: ['hidden'] });
 sync();
})();

// Referred customers see their signup bonus beside the usage line while it lasts.
(() => {
 setInterval(() => {
  const el = document.getElementById('usage-text');
  const b = window.state && state.credit && state.credit.bonus;
  if (!el || !b || !b.credits) return;
  if (!el.dataset.bonus || !el.textContent.includes('bonus')) {
   el.dataset.bonus = '1';
   el.textContent += ' · includes ' + b.credits.toLocaleString() + ' bonus credits until ' + new Date(b.expires).toLocaleDateString();
  }
 }, 1500);
})();

// Site-wide footer note: every price is in US dollars.
(() => {
 const f = document.createElement('footer');
 f.id = 'usd-note';
 f.style.cssText = 'text-align:center;padding:18px 12px 28px;font-size:12px;color:#6b6f76';
 f.textContent = 'All prices on this site are in US dollars (USD).';
 document.body.appendChild(f);
})();

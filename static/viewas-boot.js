// Admin preview: while a "view as" is active, tag every API call so the server answers as that plan or customer (read-only).
(() => {
 const v = sessionStorage.getItem('glViewAs');
 if (!v) return;
 const f = window.fetch.bind(window);
 window.fetch = (u, o = {}) => (typeof u === 'string' && u.startsWith('/api/') && !u.startsWith('/api/admin/view-as/')) ? f(u, { ...o, headers: { ...(o.headers || {}), 'X-View-As': v } }) : f(u, o);
})();

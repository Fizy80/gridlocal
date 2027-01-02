// Admin section (owner only): subscriptions, MRR, credits, customers. Scans and economics tabs are added in later stages.
(() => {
 titles.admin = ['Admin', 'Your business at a glance.', 'Subscriptions, credits, customers and scans across every account. Only you can see this.'];
 const section = document.createElement('section');
 section.id = 'admin-view'; section.hidden = true;
 document.getElementById('billing-view').after(section);
 const money = n => '$' + Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
 const num = n => Number(n || 0).toLocaleString();
 const css = document.createElement('style');
 css.textContent = `.adm-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:0 0 22px}
 .adm-card{background:#fff;border:1.5px solid rgba(13,14,15,.1);border-radius:14px;padding:14px 16px}
 .adm-card small{display:block;color:var(--muted);font-size:11.5px;font-weight:600;text-transform:uppercase;letter-spacing:.04em}
 .adm-card b{display:block;font-size:24px;margin-top:4px}
 .adm-card span{font-size:12px;color:var(--muted)}
 .adm-card.warn{border-color:#c4452a}.adm-card.warn b{color:#c4452a}
 .adm-table{width:100%;border-collapse:collapse;font-size:13px}
 .adm-table th,.adm-table td{text-align:left;padding:8px 10px;border-bottom:1px solid rgba(13,14,15,.1);vertical-align:top}
 .adm-table th{cursor:pointer;white-space:nowrap}
 .adm-table tr.neg td{background:#fdecea}
 .adm-bar{height:6px;border-radius:4px;background:rgba(13,14,15,.1);margin-top:5px;min-width:70px}.adm-bar i{display:block;height:100%;border-radius:4px;background:#2e7d32}.adm-bar i.hi{background:#e08a00}.adm-bar i.max{background:#c4452a}
 .adm-note{font-size:12px;color:var(--muted);margin:10px 0 0}
 .adm-tag{display:inline-block;font-size:11px;font-weight:700;border-radius:99px;padding:2px 8px;background:#fdecea;color:#c4452a;margin-left:6px}
 .adm-tag.ok{background:#e8f5e9;color:#1e8e3e}.adm-tag.mid{background:#fff4e0;color:#b36b00}
 .adm-tabs{display:flex;gap:8px;margin:0 0 18px}.adm-tab{padding:8px 16px;border-radius:99px;border:1.5px solid rgba(13,14,15,.15);background:#fff;font-weight:600;cursor:pointer}.adm-tab.on{background:#0d0e0f;color:#fff;border-color:#0d0e0f}
 .adm-attn{border-radius:14px;padding:12px 16px;margin:0 0 18px;font-size:13.5px}.adm-attn.bad{background:#fdecea;border:1.5px solid #c4452a}.adm-attn.ok{background:#e8f5e9;border:1.5px solid #2e7d32}.adm-attn ul{margin:6px 0 0 18px;padding:0}
 .adm-filters{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 12px}.adm-filters input,.adm-filters select{padding:8px 12px}
 .adm-table tr[data-scan]:hover td{background:rgba(13,14,15,.04)}`;
 document.head.append(css);

 let data = null, loadedAt = 0, loading = false, sortKey = 'revenue', sortDir = -1, search = '';
 let golive = null, tab = 'overview', providers = null, econ = null, econLoading = false, scansData = null, scansLoading = false, scanFilters = { customer: '', status: '', platform: '', mode: '', days: '30' }, openScanData = null;
 const PLATFORM_NAMES = { google_maps: 'Google Maps', apple_maps: 'Apple Maps', ai_mode: 'AI Mode', ai_overviews: 'AI Overviews', chatgpt: 'ChatGPT', gemini: 'Gemini' };
 const revenue = c => c.plan_price + c.pack_revenue;
 const sorters = { name: c => c.name.toLowerCase(), plan: c => c.plan_price, packs: c => c.packs, bought: c => c.credits_bought, revenue, usage: c => c.usage_pct, cost: c => c.month_cost, margin: c => c.month_margin, last: c => c.last_scan || '' };

 function cards(k) {
  const card = (label, value, sub, cls) => `<div class="adm-card ${cls || ''}"><small>${label}</small><b>${value}</b><span>${sub || ''}</span></div>`;
  return `<div class="adm-cards">
   ${card('MRR (demo)', money(k.mrr), 'ARPU ' + money(k.arpu))}
   ${card('Subscriptions', num(k.paying_accounts), num(k.accounts) + ' accounts incl. yours')}
   ${card('Active, last 30 days', num(k.active_30d), num(k.inactive_30d) + ' inactive (' + k.churn_risk_pct + '% churn risk)', k.churn_risk_pct >= 40 ? 'warn' : '')}
   ${card('Credits bought', num(k.credits_bought), num(k.packs) + ' packs · ' + money(k.pack_revenue))}
   ${card('Credits used this month', num(k.credits_used_month), 'of ' + num(k.allowance_total) + ' plan credits')}
   ${card('Provider cost this month', money(k.month_cost), 'all time ' + money(k.provider_cost))}
   ${card('Negative-margin customers', num(k.negative_margin), 'this month', k.negative_margin ? 'warn' : '')}
  </div>`;
 }
 function renewalsPanel(r) {
  r = r || [];
  return `<h3 style="margin:0 0 8px">Upcoming annual renewals</h3>` + (r.length ? `<table class="adm-table" style="max-width:560px;margin-bottom:26px"><thead><tr><th>Renews</th><th>Customer</th><th>Plan</th><th>Annual price</th></tr></thead><tbody>${r.map(x => `<tr><td>${esc(x.renews)}</td><td>${esc(x.name)}<br><small class="muted">${esc(x.email)}</small></td><td>${esc(x.plan)}</td><td>${money(x.annual_price)}</td></tr>`).join('')}</tbody></table>` : `<p class="muted" style="margin:0 0 26px">No annual customers yet. Demo switches count here.</p>`);
 }
 function plansTable(plans) {
  return `<h3 style="margin:0 0 8px">Subscriptions by plan</h3><table class="adm-table" style="max-width:560px;margin-bottom:26px"><thead><tr><th>Plan</th><th>Price</th><th>Annual price</th><th>Customers</th><th>On annual</th><th>MRR</th></tr></thead><tbody>${plans.map(p => `<tr><td>${esc(p.name)}</td><td>${money(p.price)}</td><td>${money(p.annual_price || 0)}</td><td>${p.count}</td><td>${p.annual_count || 0}</td><td>${money(p.mrr)}</td></tr>`).join('')}</tbody></table>`;
 }
 function customersTable(list) {
  const q = search.trim().toLowerCase();
  const rows = list.filter(c => !q || c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q))
   .sort((a, b) => { const f = sorters[sortKey] || revenue, x = f(a), y = f(b); return (x > y ? 1 : x < y ? -1 : 0) * sortDir; });
  const th = (k, label) => `<th data-sort="${k}">${label}${sortKey === k ? (sortDir > 0 ? ' ▲' : ' ▼') : ''}</th>`;
  const body = rows.map(c => {
   const last = c.last_scan ? new Date(c.last_scan).toLocaleDateString() : '—';
   const bar = `<div class="adm-bar"><i class="${c.usage_pct >= 100 ? 'max' : c.usage_pct >= 80 ? 'hi' : ''}" style="width:${Math.min(100, c.usage_pct)}%"></i></div>`;
   return `<tr class="${c.negative ? 'neg' : ''}"><td><a href="#" data-customer="${esc(c.email)}" title="See this customer's scans">${esc(c.name)}</a><br><small class="muted">${esc(c.email)}${c.admin ? ' · you (owner)' : ''}</small>${c.admin ? '' : `<br><button type="button" class="secondary small" data-openas="${esc(c.id)}" title="Read-only preview of what this customer sees. Logged.">Open as this customer</button>`}</td>
    <td>${esc(c.plan)}<br><small class="muted">${money(c.plan_price)}/mo</small><br><small class="muted">${c.interval === 'annual' ? 'Annual · renews ' + esc(c.renews || '—') : 'Monthly'}</small></td><td>${c.packs}</td><td>${num(c.credits_bought)}<br><small class="muted">${money(c.pack_revenue)}</small></td>
    <td>${money(revenue(c))}</td><td>${num(c.used_month)} / ${num(c.allowance)} (${c.usage_pct}%)${bar}</td><td>${money(c.month_cost)}</td>
    <td><strong>${money(c.month_margin)}</strong>${c.negative ? '<span class="adm-tag">negative</span>' : ''}${c.at_cap ? '<span class="adm-tag">at cap</span>' : ''}<br><small class="muted">cost is ${c.cost_share_pct}% of revenue</small></td><td>${c.scans}<br><small class="muted">${last}${c.active ? '' : ' · inactive'}</small></td></tr>`;
  }).join('');
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:8px"><h3 style="margin:0">Customers</h3><span style="display:flex;gap:8px;flex-wrap:wrap"><input id="adm-search" placeholder="Search name or email" value="${esc(search)}" style="padding:8px 12px;width:240px;max-width:100%"><button type="button" class="secondary small" id="adm-csv">Export CSV</button></span></div>
   <div style="overflow-x:auto"><table class="adm-table"><thead><tr>${th('name', 'Customer')}${th('plan', 'Plan')}${th('packs', 'Packs')}${th('bought', 'Credits bought')}${th('revenue', 'Revenue')}${th('usage', 'Credits used (month)')}${th('cost', 'Provider cost (month)')}${th('margin', 'Margin (month)')}${th('last', 'Scans · last')}</tr></thead><tbody>${body || '<tr><td colspan="9" class="muted">No customers match.</td></tr>'}</tbody></table></div>`;
 }

 // ChatGPT / Gemini test through DataForSEO's scraper API: a few real lookups, never part of customer scans.
 let aiTest = { id: '', res: null, loc: null, busy: false, msg: '', live: null };
 function liveBox() {
  const l = aiTest.live; if (!l) return '<p class="adm-note">Loading availability…</p>';
  const row = (p, n) => `<span style="margin-right:18px"><b>${n}</b>: ${l[p] ? 'on for customers' : 'Coming soon for customers'} <button type="button" class="secondary" data-llmlive="${p}" data-on="${l[p] ? 0 : 1}">${l[p] ? 'Turn off' : 'Turn on'}</button></span>`;
  return `<div class="adm-attn ok" style="background:#f5f5f5;border-color:rgba(13,14,15,.15);margin-top:10px"><strong>Customer availability (city-level, not grid; 4 credits per run, 5 runs per scan).</strong><div style="margin-top:6px">${row('chatgpt', 'ChatGPT')}${row('gemini', 'Gemini')}</div><p class="adm-note" style="margin:6px 0 0">Turn on only after the test above shows done with sensible answers. You can always run these scans yourself first, whatever this says.</p></div>`;
 }
 function aiTestView() {
  const a = aiTest, r = a.res;
  const rows = r ? r.results.map(x => `<tr><td>${esc(x.platform)}</td><td>${esc(x.state)}${x.error ? ' · ' + esc(x.error) : ''}</td><td>${x.cost != null ? '$' + x.cost.toFixed(4) : '—'}</td><td>${x.sources ?? '—'}</td><td>${x.mentions_business == null ? '—' : x.mentions_business ? 'yes' : 'no'}</td><td>${x.has_local_businesses == null ? '—' : x.has_local_businesses ? 'yes' : 'no'}</td><td><small>${esc((x.item_types || []).join(', '))}</small><br><small class="muted">${esc(x.excerpt || '')}</small></td></tr>`).join('') : '';
  const loc = a.loc ? `<p class="adm-note">Canada locations available: ${a.loc.total_canada_locations}. Types: ${esc((a.loc.types || []).join(', '))}. ${a.loc.matches.length ? 'Matches: ' + a.loc.matches.map(m => esc(m.name) + ' (' + esc(m.type) + ')').join('; ') : 'No match for that search.'}</p>` : '';
  return `<div class="adm-attn ok" style="background:#f5f5f5;border-color:rgba(13,14,15,.15)"><strong>Test ChatGPT and Gemini lookups.</strong> Runs 3 lookups on each platform on DataForSEO's queue (about $0.0024 each, $0.015 in total, up to 5 minutes). This is not available to customers.</div>
  <div class="adm-filters"><input id="ai-kw" placeholder="Keyword, e.g. emergency dentist" value="emergency dentist"><input id="ai-loc" placeholder="Location, e.g. Canada" value="Canada"><input id="ai-biz" placeholder="Business name to look for (optional)"><button type="button" class="primary" id="ai-start" ${a.busy ? 'disabled' : ''}>Start test</button><button type="button" class="secondary" id="ai-check" ${a.id ? '' : 'disabled'}>Check results</button><button type="button" class="secondary" id="ai-locs">List Canada locations</button></div>
  ${a.msg ? `<p class="adm-note">${esc(a.msg)}</p>` : ''}${loc}${liveBox()}
  ${r ? `<h3 style="margin:12px 0 8px">${esc(r.keyword)} · ${esc(r.location)} · cost so far $${r.cost_so_far.toFixed(4)}</h3><div style="overflow-x:auto"><table class="adm-table"><thead><tr><th>Platform</th><th>State</th><th>Cost</th><th>Sources</th><th>Names business</th><th>Local businesses</th><th>Result types and excerpt</th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}`;
 }
 async function aiAction(kind) {
  const v = id => (document.getElementById(id) || {}).value || '';
  const keep = { kw: v('ai-kw'), loc: v('ai-loc'), biz: v('ai-biz') };
  aiTest.busy = true; aiTest.msg = 'Working…'; draw();
  try {
   if (kind === 'start') { const r = await api('admin/llm-test/start', { keyword: keep.kw, location: keep.loc, business: keep.biz, runs: 3 }); aiTest.id = r.id; aiTest.res = null; aiTest.msg = `Started ${r.tasks.filter(t => t.task_id).length} lookups (posted cost $${r.posted_cost}). ${r.tasks.filter(t => t.error).map(t => t.platform + ': ' + t.error).join(' | ')} Wait a few minutes, then press Check results.`; }
   if (kind === 'check') { aiTest.res = await api('admin/llm-test?id=' + aiTest.id); aiTest.msg = ''; }
   if (kind === 'locs') { aiTest.loc = await api('admin/llm-test?locations=1&q=' + encodeURIComponent(keep.loc === 'Canada' ? '' : keep.loc)); aiTest.msg = ''; }
  } catch (e) { aiTest.msg = e.message; }
  aiTest.busy = false; draw();
  const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; }; set('ai-kw', keep.kw); set('ai-loc', keep.loc); set('ai-biz', keep.biz);
 }
 const GL_BADGE = { ok: ['#e8f5e9', '#2e7d32', 'Done'], todo: ['#fdecea', '#c4452a', 'To do'], manual: ['#fff4e0', '#8a5200', 'Tick when done'], optional: ['#eef0f3', '#5b6068', 'Optional'] };
 function goLiveView() {
  if (!golive) return '<p class="adm-note">Loading the checklist…</p>';
  const groups = ['Scans', 'Payments', 'Trust', 'Growth', 'Click-test'], fs = golive.free_scan || {};
  const row = r => { const b = GL_BADGE[r.status] || GL_BADGE.todo; return `<tr><td style="width:110px"><span style="background:${b[0]};color:${b[1]};border-radius:99px;padding:3px 10px;font-weight:700;font-size:12px;white-space:nowrap">${b[2]}</span></td><td><b>${esc(r.title)}</b>${r.owner_go ? ' <span style="background:#15171a;color:#fff;border-radius:99px;padding:2px 8px;font-size:11px">needs Hafiz’s go-ahead</span>' : ''}<br><span class="muted">${esc(r.detail)}</span>${r.status !== 'ok' && r.how ? `<br><small>${esc(r.how)}</small>` : ''}</td><td style="width:90px">${r.manual ? `<label><input type="checkbox" data-gltick="${r.id}" ${r.status === 'ok' ? 'checked' : ''}> done</label>` : ''}</td></tr>`; };
  const sections = groups.map(g => { const rows = golive.items.filter(r => r.group === g); return rows.length ? `<h3>${g === 'Click-test' ? 'Click-test: sign-up to report' : g}</h3><table class="adm-table">${rows.map(row).join('')}</table>` : ''; }).join('');
  const free = `<div class="adm-card" style="margin:18px 0"><h3>Free live 7x7 check for visitors</h3><p class="muted">Each check costs about $${fs.cost_each} in lookups. One per email, one per network a day, and a daily cap. Page: <code>/free-scan</code>. Today: ${fs.started_today || 0} started, ${fs.finished_today || 0} finished, ${fs.used_today || 0} of ${fs.daily_cap} used.</p><label><input type="checkbox" id="fs-on" ${fs.enabled ? 'checked' : ''}> Open the free check</label> &nbsp; Daily cap <input id="fs-cap" type="number" min="0" max="500" value="${fs.daily_cap}" style="width:80px"> (at most about $${fs.max_cost_today} a day) <div style="margin-top:12px"><b>Free review checker</b> <span class="muted">(one Maps lookup, about $0.002, 3 per network a day; the review link generator is free and always on at <code>/review-tools</code>)</span><br><label><input type="checkbox" id="rv-on" ${fs.review_enabled ? 'checked' : ''}> Open the review checker</label> &nbsp; Daily cap <input id="rv-cap" type="number" min="0" max="1000" value="${fs.review_cap}" style="width:80px"> (${fs.review_used_today || 0} used today, at most about $${(fs.review_cap * 0.002).toFixed(2)} a day)</div><p><button type="button" class="adm-tab" id="fs-save">Save</button></p></div>`;
  return `<div class="adm-attn ${golive.ready ? 'ok' : 'bad'}"><b>${golive.ready ? 'Everything required is done.' : golive.open + ' step' + (golive.open === 1 ? '' : 's') + ' still open before going fully live.'}</b> Switching Stripe to live mode is never done from here: it needs Hafiz’s explicit go-ahead.</div>${sections}${free}`;
 }

 function tabs() {
  const t = (id, label) => `<button type="button" class="adm-tab ${tab === id ? 'on' : ''}" data-tab="${id}">${label}</button>`;
  return `<div class="adm-tabs">${t('overview', 'Overview & customers')}${t('scans', 'Scans')}${t('economics', 'Economics')}${t('aitest', 'AI platform test')}${t('golive', 'Go-live')}</div>`;
 }
 function attention(d) {
  const k = d.kpis, items = [];
  if (k.failed_scans_7d) items.push(`<a href="#" data-attn="problem">${k.failed_scans_7d} failed or partial scan${k.failed_scans_7d === 1 ? '' : 's'} in the last 7 days</a>`);
  const pv = c => ` <a href="#" data-openas="${esc(c.id)}" title="Read-only preview of what this customer sees">Preview as customer</a>`;
  const neg = d.customers.filter(c => c.negative);
  if (neg.length) items.push(`${neg.length} negative-margin customer${neg.length === 1 ? '' : 's'}: ${neg.map(c => esc(c.name) + pv(c)).join('; ')}`);
  const capped = d.customers.filter(c => c.at_cap);
  if (capped.length) items.push(`${capped.length} account${capped.length === 1 ? '' : 's'} at the monthly spend cap (live scans paused): ${capped.map(c => esc(c.name) + pv(c)).join('; ')}`);
  const near = d.customers.filter(c => !c.admin && c.usage_pct >= 80);
  if (near.length) items.push(`${near.length} account${near.length === 1 ? '' : 's'} at 80%+ of plan credits: ${near.map(c => esc(c.name) + ' (' + c.usage_pct + '%)' + pv(c)).join('; ')}`);
  (providers || []).filter(p => p.low || !p.ok).forEach(p => items.push(esc(p.name) + ': ' + (p.ok ? esc(p.label) + ' (running low)' : esc(p.error || 'unavailable'))));
  return `<div class="adm-attn ${items.length ? 'bad' : 'ok'}"><strong>${items.length ? 'Needs attention' : 'All clear'}</strong>${items.length ? '<ul>' + items.map(i => '<li>' + i + '</li>').join('') + '</ul>' : ' No failed scans, negative margins or accounts near their credit limit.'}</div>`;
 }
 function csvExport() {
  if (!data) return;
  const cols = [['name', 'Name'], ['email', 'Email'], ['plan', 'Plan'], ['plan_price', 'Plan price'], ['packs', 'Packs'], ['credits_bought', 'Credits bought'], ['pack_revenue', 'Pack revenue'], ['used_month', 'Credits used (month)'], ['allowance', 'Plan credits'], ['usage_pct', 'Usage %'], ['month_cost', 'Provider cost (month)'], ['month_margin', 'Margin (month)'], ['scans', 'Scans'], ['last_scan', 'Last scan']];
  const cell = v => { v = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
  const csv = [cols.map(c => cell(c[1])).join(',')].concat(data.customers.map(r => cols.map(c => cell(r[c[0]])).join(','))).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const a = document.createElement('a'); a.href = url; a.download = 'gridlocal-customers-' + new Date().toISOString().slice(0, 10) + '.csv'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
 }
 const ago = iso => { const m = Math.max(1, Math.round((Date.now() - new Date(iso)) / 60000)); return m < 60 ? m + 'm ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago'; };
 const statusTag = s => `<span class="adm-tag ${s === 'complete' ? 'ok' : ['failed', 'partial', 'interrupted'].includes(s) ? '' : 'mid'}">${esc(s)}</span>`;
 function scansView() {
  if (openScanData) return scanDetail(openScanData);
  const f = scanFilters, d = scansData;
  const opt = (v, cur, label) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${label}</option>`;
  const filters = `<div class="adm-filters">
   <input id="sf-customer" placeholder="Customer email" value="${esc(f.customer)}">
   <select id="sf-status">${opt('', f.status, 'Any status')}${opt('problem', f.status, 'Failed / partial / interrupted')}${opt('complete', f.status, 'Complete')}${opt('running', f.status, 'Running')}${opt('failed', f.status, 'Failed')}${opt('partial', f.status, 'Partial')}</select>
   <select id="sf-platform">${opt('', f.platform, 'Any platform')}${Object.entries(PLATFORM_NAMES).map(([k, v]) => opt(k, f.platform, v)).join('')}</select>
   <select id="sf-mode">${opt('', f.mode, 'Live and sample')}${opt('live', f.mode, 'Live only')}${opt('demo', f.mode, 'Sample only')}</select>
   <select id="sf-days">${opt('1', f.days, 'Last 24 hours')}${opt('7', f.days, 'Last 7 days')}${opt('30', f.days, 'Last 30 days')}${opt('365', f.days, 'Last year')}${opt('', f.days, 'All time')}</select></div>`;
  if (!d) return filters + '<p class="muted">Loading scans…</p>';
  const t = d.totals;
  const sum = `<p class="muted" style="font-size:12.5px;margin:0 0 10px">${t.scans} scans${t.scans >= d.limit ? ' (showing the latest ' + d.limit + ')' : ''} · ${t.problem} failed, partial or interrupted · ${t.failed_points} failed points · ${t.cached_points} of ${t.points} points served from cache · ${t.credits.toLocaleString()} credits · ${money(t.cost)} provider cost</p>`;
  const rows = d.scans.map(s => `<tr data-scan="${esc(s.id)}" class="${['failed', 'partial', 'interrupted'].includes(s.status) ? 'neg' : ''}" style="cursor:pointer">
   <td>${esc(s.business)}<br><small class="muted">${esc(s.email)}</small></td><td>${esc(s.keyword)}</td><td>${esc(PLATFORM_NAMES[s.platform] || s.platform)}<br><small class="muted">${esc(s.mode === 'live' ? 'live' : 'sample')} · ${s.size}×${s.size}</small></td>
   <td>${statusTag(s.status)}${s.failed ? `<br><small class="muted">${s.failed} failed: ${esc(Object.entries(s.error_kinds).map(([k, v]) => v + ' ' + k).join(', '))}</small>` : ''}</td>
   <td>${s.completed}/${s.total}${s.cached_points ? `<br><small class="muted">${s.cached_points} cached</small>` : ''}</td><td>${s.average == null ? '—' : s.average}</td><td>${num(s.credits)}</td><td>${s.mode === 'live' ? money(s.cost) : '—'}</td><td>${ago(s.created)}</td></tr>`).join('');
  return filters + sum + `<div style="overflow-x:auto"><table class="adm-table"><thead><tr><th>Business · customer</th><th>Keyword</th><th>Platform</th><th>Status</th><th>Points</th><th>Avg rank</th><th>Credits</th><th>Provider cost</th><th>When</th></tr></thead><tbody>${rows || '<tr><td colspan="9" class="muted">No scans match these filters.</td></tr>'}</tbody></table></div><p class="adm-note">Click a row to open its results.</p>`;
 }
 function scanDetail(sc) {
  const m = sc.metrics || {};
  const cell = p => {
   const bad = p.status === 'error';
   const r = p.rank;
   const col = bad ? '#9e9e9e' : r == null ? '#c4452a' : r <= 3 ? '#2e7d32' : r <= 10 ? '#e08a00' : '#d9622b';
   return `<button type="button" data-point="${sc.points.indexOf(p)}" title="Point ${p.row + 1},${p.col + 1}" style="background:${col};color:#fff;border:0;border-radius:8px;min-height:38px;font-weight:700;cursor:pointer">${bad ? '!' : r == null ? '20+' : r}</button>`;
  };
  const grid = sc.points.some(p => p.row != null) ? `<div style="display:grid;grid-template-columns:repeat(${sc.size || 1},minmax(34px,52px));gap:4px;margin:12px 0">${sc.points.map(cell).join('')}</div>` : '<p class="muted">This scan has no grid.</p>';
  return `<p><a href="#" data-back="1">← Back to all scans</a></p>
   <h3 style="margin:0">${esc(sc.business_name)} · “${esc(sc.keyword)}” ${statusTag(sc.status)}</h3>
   <p class="muted" style="font-size:12.5px;margin:4px 0 0">${esc(sc.account_email)} · ${esc(PLATFORM_NAMES[sc.platform] || sc.platform || 'Google Maps')} · ${sc.mode === 'live' ? 'live' : 'sample data'} · ${sc.size}×${sc.size} · ${new Date(sc.created).toLocaleString()} · ${num(sc.credits)} credits${sc.mode === 'live' ? ' · provider cost ' + money(sc.cost) : ''}</p>
   <div class="adm-cards" style="margin-top:14px"><div class="adm-card"><small>Average rank</small><b>${m.average == null ? '—' : m.average}</b></div><div class="adm-card"><small>Top 3 coverage</small><b>${m.top3 == null ? '—' : m.top3 + '%'}</b></div><div class="adm-card"><small>Points done</small><b>${m.completed}/${m.total}</b></div><div class="adm-card"><small>Found</small><b>${m.found}</b></div></div>
   ${grid}<div id="adm-point" class="adm-note">Click a cell to see that point's competitors or its error.</div>`;
 }
 function pointDetail(p) {
  if (p.status === 'error') return `<strong>Failed:</strong> ${esc(p.error || 'Unknown error')} <span class="muted">(${esc(p.error_kind || 'error')})</span>`;
  const rows = (p.competitors || []).slice(0, 8).map((c, i) => `<li>${i + 1}. ${esc(c.name || '—')}${c.target ? ' <b>(this business)</b>' : ''}</li>`).join('');
  return `<strong>Rank ${p.rank == null ? 'not found' : p.rank}</strong>${p.cached ? ' · from cache' : ''}<ol style="margin:6px 0 0;padding-left:0;list-style:none">${rows || '<li class="muted">No competitor list for this point.</li>'}</ol>`;
 }
 function providerPanel(list) {
  if (!list) return '<div class="adm-attn ok" style="background:#f5f5f5;border-color:rgba(13,14,15,.15)">Checking provider balances…</div>';
  return `<div class="adm-cards" style="margin-bottom:18px">${list.map(p => `<div class="adm-card ${p.low || !p.ok ? 'warn' : ''}"><small>${esc(p.name)} · ${esc(p.serves)}</small><b style="font-size:19px">${p.ok ? esc(p.label) : 'Unavailable'}</b><span>${p.ok ? esc(p.detail || '') : esc(p.error || '')}${p.low ? ' <strong>Running low.</strong>' : ''}</span></div>`).join('')}</div>`;
 }
 function econView(d) {
  if (!d) return '<p class="muted">Loading economics…</p>';
  const pct = n => n + '%';
  const plat = d.platforms.map(p => `<tr class="${p.floor_ok ? '' : 'neg'}"><td>${esc(p.name)}</td><td>${p.credits_per_point}</td><td>${p.scans}</td><td>${num(p.credits_charged)}</td><td>${money(p.provider_cost)}</td>
   <td>${'$' + p.cost_per_point.toFixed(4)}${p.observed ? '' : '<br><small class="muted">published price</small>'}</td><td>${'$' + p.floor_credit_price.toFixed(5)}<br><small class="muted">vs cheapest plan ${'$' + p.cheapest_credit_price.toFixed(5)}</small></td>
   <td>${p.floor_ok ? '<span class="adm-tag ok">OK</span>' : '<span class="adm-tag">below floor</span>'}</td><td>${p.cache_hits} repeats · ${p.cached_points} cached pts<br><small class="muted">${money(p.saved_cost)} saved</small></td></tr>`).join('');
  const plans = d.plans.map(p => `<tr class="${p.worst_case_margin_pct < d.min_margin_pct ? 'neg' : ''}"><td>${esc(p.name)}</td><td>${money(p.price)}</td><td>${num(p.credits)}</td><td>${'$' + p.price_per_credit.toFixed(5)}</td><td>${money(p.worst_case_cost)}</td><td><strong>${pct(p.worst_case_margin_pct)}</strong></td><td>${money(p.annual_price || 0)}<br><small class="muted">${'$' + (p.annual_per_credit || 0).toFixed(5)} / credit</small></td><td class="${p.annual_ok ? '' : 'neg'}"><strong>${pct(p.annual_margin_pct)}</strong></td></tr>`).join('');
  const st = d.settings || {};
  const num2 = (id, label, val, hint) => `<label style="display:grid;gap:4px;font-size:12.5px;font-weight:600">${label}<input id="${id}" type="number" step="any" value="${esc(val)}" style="padding:8px 10px;width:150px"><span class="muted" style="font-weight:400">${hint}</span></label>`;
  const chk = (id, label, val) => `<label style="display:flex;gap:8px;align-items:center;font-size:13px"><input id="${id}" type="checkbox" ${val ? 'checked' : ''}> ${label}</label>`;
  const guard = `<h3 style="margin:26px 0 8px">Margin guardrails</h3><div class="adm-card" style="max-width:900px"><div style="display:flex;flex-wrap:wrap;gap:18px;margin-bottom:12px">
   ${num2('gs-margin', 'Minimum margin on every credit (%)', st.min_margin_pct, 'Floor price = provider cost + this margin')}
   ${num2('gs-cap', 'Monthly spend cap per account (%)', st.spend_cap_pct, 'Pause live scans when provider cost reaches this share of what the account pays this month')}
   ${num2('gs-annual', 'Minimum margin, annual plans (%)', st.annual_min_margin_pct, 'Annual plans pay 20% less per month, so they get their own floor')}
   ${num2('gs-searchapi', 'SearchApi.io low warning (% left)', st.low_searchapi_pct, 'Warn below this share of monthly searches')}
   ${num2('gs-dfs', 'DataForSEO low warning ($)', st.low_dataforseo_usd, 'Warn below this balance')}</div>
   <div style="display:grid;gap:6px;margin-bottom:12px">${chk('gs-floor', 'Block scans on a platform when its credit price falls below the floor', st.enforce_floor)}${chk('gs-enforce', 'Pause an account\'s live scans when it hits the spend cap', st.enforce_cap)}</div>
   <button type="button" class="secondary small" id="gs-save">Save guardrails</button>
   <p class="adm-note">Unlimited accounts (owner only): ${(d.unlimited || []).map(esc).join(', ') || 'none'}${(d.unlimited || []).length > 1 ? ' <strong style="color:#c4452a">more than one: check GRIDLOCAL_LIVE_EMAILS</strong>' : ''}. No other account can be free or unlimited. Defaults: 30% margin, 60% cap (leaves about 30% after the 25%-of-profit affiliate commission).</p></div>`;
  return `<h3 style="margin:0 0 8px">Provider balances</h3>${providerPanel(d.providers)}
   <div class="adm-cards"><div class="adm-card"><small>Saved by the cache</small><b>${money(d.cache.cost_saved)}</b><span>${d.cache.hits} repeat scans · ${num(d.cache.credits_saved)} credits not charged</span></div>
   <div class="adm-card ${d.failed.scans ? 'warn' : ''}"><small>Failed or partial scans</small><b>${d.failed.scans}</b><span>${d.failed.points} failed points · ${money(d.failed.cost)} provider cost</span></div></div>
   <h3 style="margin:0 0 8px">Margin by platform (this month)</h3><div style="overflow-x:auto"><table class="adm-table" style="margin-bottom:24px"><thead><tr><th>Platform</th><th>Credits / point</th><th>Live scans</th><th>Credits charged</th><th>Provider cost</th><th>Cost / point</th><th>Floor price / credit (cost + ${d.min_margin_pct}%)</th><th>Floor check</th><th>Cache</th></tr></thead><tbody>${plat}</tbody></table></div>
   <h3 style="margin:0 0 8px">Margin by plan if every credit is used on the most expensive platform</h3><table class="adm-table" style="max-width:760px"><thead><tr><th>Plan</th><th>Price</th><th>Credits</th><th>Price / credit</th><th>Worst-case cost</th><th>Worst-case margin</th><th>Annual price</th><th>Annual margin (min ${d.annual_min_margin_pct}%)</th></tr></thead><tbody>${plans}</tbody></table>
   ${guard}<p class="adm-note">${esc(d.note)}</p>`;
 }
 let trackData = null;
 const TRACK_LABELS = [['view_landing', 'Visited the homepage'], ['hero_try', 'Used the hero sample box'], ['view_gta', 'Reached Grid-to-Action'], ['click_gta_spot', 'Clicked a grid spot'], ['view_before_after', 'Reached before/after'], ['view_free_scan', 'Opened the free check'], ['view_review_tools', 'Opened the review tools'], ['review_link_made', 'Made a review link'], ['review_check_run', 'Ran a review check'], ['free_scan_start', 'Started a free check'], ['free_scan_done', 'Finished a free check'], ['pick_plan', 'Picked a plan']];
 function trackPanel() {
  if (!trackData) return '';
  const days = Object.keys(trackData.days || {}).sort().reverse().slice(0, 7);
  if (!days.length) return '<div class="adm-card" style="margin:0 0 22px"><h3>Homepage visitors</h3><p class="adm-note">No homepage counts yet.</p></div>';
  const sum = ev => days.reduce((n, d) => n + ((trackData.days[d] || {})[ev] || 0), 0), base = sum('view_landing') || 1;
  return `<div class="adm-card" style="margin:0 0 22px"><h3>Homepage visitors, last ${days.length} days</h3><table class="adm-table"><tr><th>Step</th><th>Visits</th><th>Share of visitors</th>${days.map(d => `<th>${esc(d.slice(5))}</th>`).join('')}</tr>${TRACK_LABELS.map(([ev, label]) => `<tr><td>${label}</td><td>${sum(ev)}</td><td>${Math.round(100 * sum(ev) / base)}%</td>${days.map(d => `<td>${(trackData.days[d] || {})[ev] || 0}</td>`).join('')}</tr>`).join('')}</table><p class="adm-note">Counts only, once per visit. No IP addresses, cookies or identities are stored.</p></div>`;
 }
 function draw() {
  if (!data) return;
  const focus = document.activeElement && ['adm-search', 'sf-customer'].includes(document.activeElement.id) ? document.activeElement.id : null;
  const body = tab === 'golive' ? goLiveView() : tab === 'scans' ? scansView() : tab === 'aitest' ? aiTestView() : tab === 'economics' ? econView(econ)
   : attention(data) + providerPanel(providers) + cards(data.kpis) + trackPanel() + plansTable(data.plans) + renewalsPanel(data.renewals) + customersTable(data.customers) + `<p class="adm-note">${esc(data.note)}</p>`;
  section.innerHTML = tabs() + body;
  if (focus) { const i = document.getElementById(focus); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
 }
 async function loadScans() {
  if (scansLoading) return; scansLoading = true;
  try {
   const q = new URLSearchParams(Object.entries(scanFilters).filter(([, v]) => v)).toString();
   scansData = await api('admin/scans' + (q ? '?' + q : ''));
  } catch (e) { scansData = { scans: [], totals: { scans: 0, problem: 0, failed_points: 0, cached_points: 0, points: 0, credits: 0, cost: 0 }, limit: 300 }; toast(e.message); }
  finally { scansLoading = false; draw(); }
 }
 async function loadProviders() { try { providers = (await api('admin/providers')).providers; } catch (e) { providers = []; } draw(); }
 async function loadEcon() {
  if (econLoading) return; econLoading = true;
  try { econ = await api('admin/economics'); providers = econ.providers; } catch (e) { toast(e.message); } finally { econLoading = false; draw(); }
 }
 let filterTimer = 0;
 const refilter = () => { scansData = null; draw(); clearTimeout(filterTimer); filterTimer = setTimeout(loadScans, 350); };
 section.addEventListener('click', async e => {
  const t = e.target;
  const tabBtn = t.closest('[data-tab]');
  if (tabBtn) { tab = tabBtn.dataset.tab; openScanData = null; if (tab === 'scans' && !scansData) loadScans(); if (tab === 'economics') { econ = null; loadEcon(); } if (tab === 'golive') api('admin/golive').then(r => { golive = r; draw(); }, x => toast(x.message)); if (tab === 'aitest') api('admin/llm-live').then(r => { aiTest.live = r; draw(); }, () => {}); draw(); return; }
  const lv = t.closest && t.closest('[data-llmlive]'); if (lv) { api('admin/llm-live', { platform: lv.dataset.llmlive, live: lv.dataset.on === '1' }).then(r => { aiTest.live = r; draw(); }, x => toast(x.message)); return; }
  if (t.id === 'fs-save') { api('admin/free-scan', { enabled: document.getElementById('fs-on').checked, daily_cap: Number(document.getElementById('fs-cap').value), review_enabled: document.getElementById('rv-on').checked, review_cap: Number(document.getElementById('rv-cap').value) }).then(r => { golive = r; draw(); toast('Free check settings saved.'); }, x => toast(x.message)); return; }
  const gt = t.closest && t.closest('[data-gltick]'); if (gt) { api('admin/golive', { id: gt.dataset.gltick, done: gt.checked }).then(r => { golive = r; draw(); }, x => toast(x.message)); return; }
  if (t.id === 'ai-start') return aiAction('start');
  if (t.id === 'ai-check') return aiAction('check');
  if (t.id === 'ai-locs') return aiAction('locs');
  const openAs = t.closest('[data-openas]');
  if (openAs) {
   e.preventDefault(); openAs.disabled = true;
   try { const r = await api('admin/view-as/start', { view: 'customer:' + openAs.dataset.openas }); sessionStorage.setItem('glViewAs', r.view); sessionStorage.setItem('glViewLabel', r.label); location.reload(); }
   catch (x) { openAs.disabled = false; toast(x.message); }
   return;
  }
  const cust = t.closest('[data-customer]');
  if (cust) { e.preventDefault(); scanFilters = { ...scanFilters, customer: cust.dataset.customer, status: '', days: '' }; tab = 'scans'; openScanData = null; refilter(); return; }
  const attn = t.closest('[data-attn]');
  if (attn) { e.preventDefault(); scanFilters = { customer: '', status: 'problem', platform: '', mode: '', days: '7' }; tab = 'scans'; openScanData = null; refilter(); return; }
  if (t.closest('[data-back]')) { e.preventDefault(); openScanData = null; draw(); return; }
  if (t.closest('#adm-csv')) { csvExport(); return; }
  if (t.closest('#gs-save')) {
   const v = id => Number(document.getElementById(id).value), k = id => document.getElementById(id).checked;
   try { const r = await api('admin/settings', { min_margin_pct: v('gs-margin'), annual_min_margin_pct: v('gs-annual'), spend_cap_pct: v('gs-cap'), low_searchapi_pct: v('gs-searchapi'), low_dataforseo_usd: v('gs-dfs'), enforce_floor: k('gs-floor'), enforce_cap: k('gs-enforce') }); toast('Guardrails saved.'); econ = null; loadEcon(); data = null; load(); } catch (err) { toast(err.message); }
   return;
  }
  const pt = t.closest('[data-point]');
  if (pt && openScanData) { const box = document.getElementById('adm-point'); box.innerHTML = pointDetail(openScanData.points[Number(pt.dataset.point)]); return; }
  const row = t.closest('tr[data-scan]');
  if (row) { try { openScanData = await api('admin/scans/' + row.dataset.scan); draw(); } catch (err) { toast(err.message); } return; }
  const th = t.closest('th[data-sort]'); if (!th) return; const k = th.dataset.sort; if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = k === 'name' ? 1 : -1; } draw();
 });
 section.addEventListener('input', e => {
  if (e.target.id === 'adm-search') { search = e.target.value; draw(); }
  if (e.target.id === 'sf-customer') { scanFilters.customer = e.target.value; refilter(); }
 });
 section.addEventListener('change', e => {
  const m = { 'sf-status': 'status', 'sf-platform': 'platform', 'sf-mode': 'mode', 'sf-days': 'days' }[e.target.id];
  if (m) { scanFilters[m] = e.target.value; refilter(); }
 });

 async function load() {
  if (loading) return; loading = true;
  try { data = await api('admin/overview'); loadedAt = Date.now(); api('admin/track').then(r => { trackData = r; draw(); }, () => {}); draw(); if (!providers) loadProviders(); } catch (e) { section.innerHTML = '<p class="muted">Could not load the admin data. ' + esc(e.message) + '</p>'; } finally { loading = false; }
 }

 // Show the nav button for the owner only, and refresh while the section is open.
 setInterval(() => {
  const nav = document.querySelector('nav[aria-label="Workspace"]');
  const admin = !!state?.account?.admin;
  let btn = document.getElementById('nav-admin');
  if (admin && nav && !btn) { btn = document.createElement('button'); btn.id = 'nav-admin'; btn.dataset.view = 'admin'; btn.innerHTML = '<b class="ico">★</b><span>Admin</span>'; nav.append(btn); }
  if (!admin && btn) btn.remove();
  if (admin && !section.hidden && Date.now() - loadedAt > 30000) load();
 }, 1000);
 new MutationObserver(() => { if (!section.hidden && !data) load(); }).observe(section, { attributes: true, attributeFilter: ['hidden'] });
})();

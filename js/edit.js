// Manual data entry: edit every table of the report in the browser, like the Excel sheet.
// Works on a draft copy; nothing changes for other users until "Save to dashboard".
import { ensureShapes, recompute, blankMonth, addMonths, trendRow, TREND_KEYS, CAT_NUM, FAMILY_ITEM } from './compute.js';

const TABS = [['info', 'Report info'], ['cats', 'Catalogue'], ['plan', 'Daily plan'], ['daily', 'Daily actuals'],
  ['disp', 'Dispatch'], ['zv', 'ZV forecast'], ['exp', 'Export DBs']];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const sum = (a) => a.reduce((s, x) => s + (x || 0), 0);
const dayNo = (iso) => +iso.slice(8, 10);
const dow = (iso) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(iso + 'T12:00:00').getDay()];

export function initEditor(ctx) {
  const { ui, $, esc, fmt, pct, render, toast } = ctx;
  ui.edit = { tab: 'info', q: '', family: '', hideEmpty: true };

  /* ───────── draft handling ───────── */
  function ensureDraft() {
    if (!ui.draft) {
      ui.draft = ensureShapes(JSON.parse(JSON.stringify(ui.data)));
      ui.dirty = false;
    }
    return ui.draft;
  }
  const markDirty = () => { ui.dirty = true; const b = $('#dirtyFlag'); if (b) b.hidden = false; };
  const num = (v) => (v === '' ? null : +v);
  const num0 = (v) => (v === '' ? 0 : +v);
  const cell = (v) => (v ? esc(v) : '');

  const inp = (k, i, f, v, o = {}) =>
    `<input class="cell ${o.cls || ''}" type="${o.type || 'number'}" ${o.type ? '' : 'step="any"'} data-k="${k}" data-i="${i}" ${f != null ? `data-f="${f}"` : ''} ${o.j != null ? `data-j="${o.j}"` : ''} value="${cell(v)}" ${o.list ? `list="${o.list}"` : ''} ${o.ph ? `placeholder="${o.ph}"` : ''} ${o.ro ? 'readonly' : ''}>`;
  const dv = (key, cls = '') => `<td class="ro ${cls}" data-d="${key}"></td>`;

  /* ───────── derived values shown live ───────── */
  function derived(t, key) {
    const p = key.split('.');
    const tot = t.families.find((f) => f.total);
    const f1 = (n) => fmt(n);
    switch (p[0]) {
      case 'kpi': return p[1] === 'pct' ? pct(tot.pct) : p[1] === 'run' ? `${fmt(t.meta.runRate)} / ${fmt(t.meta.askingRate)}` : f1(tot[p[1]]);
      case 'cat': { const c = t.cats[+p[1]]; if (!c) return ''; if (p[2] === 'done') return f1((c.dispatch || 0) + (c.ready || 0));
        if (p[2] === 'vs') return c.planned > 0 ? pct(((c.dispatch || 0) + (c.ready || 0)) / c.planned, 0) : '–'; return f1(c[p[2]]); }
      case 'plan': if (p[1] === 'all') return f1(sum(t.plan.rows.map((r) => r.total)));
        if (p[1] === 'col') return f1(sum(t.plan.rows.map((r) => r.daily[+p[2]]))) || '';
        return f1(t.plan.rows[+p[1]]?.[p[2]]);
      case 'disp': { const r = t.dispatch.rows; if (p[1] === 'all') return f1(sum(r.map((x) => sum(x.qty))));
        if (p[1] === 'col') return f1(sum(r.map((x) => x.qty[+p[2]]))) || ''; return f1(sum(r[+p[1]]?.qty || [])); }
      case 'trend': { const R = t.trend.rows, i = +p[1]; const find = (re) => R.find((x) => re.test(x.label));
        if (p[1] === 'col') { const row = R.find((x, n) => n === TREND_KEYS.indexOf(p[2])); return f1(sum(row.values)); }
        if (p[2] === 'tp') return f1(find(/^total.*plan/i).values[i]);
        if (p[2] === 'ta') return f1(find(/^total.*achiev/i).values[i]);
        return f1(find(/^cumm/i).values[i]); }
      default: return '';
    }
  }
  function refreshDerived() {
    const t = JSON.parse(JSON.stringify(ui.draft));
    recompute(t);
    document.querySelectorAll('#view [data-d]').forEach((el) => { el.textContent = derived(t, el.dataset.d); });
  }

  /* ───────── sub-views ───────── */
  const famList = (d) => [...new Set(d.cats.map((c) => c.family).filter(Boolean))];
  const datalists = (d) => `<datalist id="dl-cats">${d.cats.map((c) => `<option value="${esc(c.cat)}">`).join('')}</datalist>
    <datalist id="dl-fams">${famList(d).map((f) => `<option value="${esc(f)}">`).join('')}</datalist>`;

  function tabInfo(d) {
    const m = d.meta;
    return `<div class="panel"><h2>Report information</h2>
    <div class="form">
      <label>Company / plant name<input type="text" data-k="meta" data-f="company" value="${esc(m.company || '')}"></label>
      <label>Month<input type="month" data-k="meta" data-f="month" value="${esc(m.month)}"></label>
      <label>Statement date (data is as of this day)<input type="date" data-k="meta" data-f="statementDate" value="${esc(m.statementDate || '')}"></label>
      <label>Working days in month<input type="number" min="1" max="31" data-k="meta" data-f="workingDays" value="${m.workingDays || 26}"></label>
    </div>
    <p class="muted">Days completed, run rate, asking rate, completion % and adherence are calculated for you from the numbers you enter.</p></div>
    <div class="panel"><h2>Start a new month</h2>
      <p class="muted">Copies all catalogue lines, plan lines and forecast lines from the current data and clears every quantity, so you can fill the new month from zero.</p>
      <div class="form"><label>New month<input type="month" id="nm-month" value="${esc(addMonths(m.month, 1))}"></label>
      <label>Statement date<input type="date" id="nm-date" value="${esc(addMonths(m.month, 1))}-01"></label></div>
      <button class="btn" id="nm-go">Create blank month</button></div>`;
  }

  function tabCats(d) {
    const q = ui.edit.q.trim().toLowerCase(), fam = ui.edit.family;
    const hasPlan = new Set(d.plan.rows.map((r) => r.cat));
    const rows = d.cats.map((c, i) => [c, i]).filter(([c]) =>
      (!fam || c.family === fam) && (!q || c.cat.toLowerCase().includes(q)) &&
      (!ui.edit.hideEmpty || c._new || CAT_NUM.some((k) => c[k]) || c.stoppers));
    const body = rows.map(([c, i]) => `<tr>
      <td class="sticky-col">${inp('cat', i, 'cat', c.cat, { type: 'text', cls: 'w-cat', ph: 'Cat no' })}</td>
      <td>${inp('cat', i, 'family', c.family, { type: 'text', list: 'dl-fams', cls: 'w-fam' })}</td>
      <td>${inp('cat', i, 'schedule', c.schedule)}</td>
      ${hasPlan.has(c.cat) ? dv(`cat.${i}.planned`) : `<td>${inp('cat', i, 'planned', c.planned, { ph: '·' })}</td>`}
      <td>${inp('cat', i, 'dispatch', c.dispatch)}</td><td>${inp('cat', i, 'ready', c.ready)}</td>
      ${dv(`cat.${i}.bal`)}${dv(`cat.${i}.vs`)}
      <td>${inp('cat', i, 'yPlan', c.yPlan)}</td><td>${inp('cat', i, 'yActual', c.yActual)}</td>
      <td>${inp('cat', i, 'tFab', c.tFab)}</td><td>${inp('cat', i, 'tPC', c.tPC)}</td>
      <td>${inp('cat', i, 'tAsm', c.tAsm)}</td><td>${inp('cat', i, 'tmrw', c.tmrw)}</td>
      <td>${inp('cat', i, 'stoppers', c.stoppers, { type: 'text', cls: 'w-note' })}</td>
      <td><button class="x" data-del="cats" data-i="${i}" title="Remove line">×</button></td></tr>`).join('');
    return `<div class="panel">
      <div class="filters">
        <input type="search" id="eq" placeholder="Search catalogue no…" value="${esc(ui.edit.q)}">
        <select id="ef"><option value="">All families</option>${famList(d).map((f) => `<option ${fam === f ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select>
        <label><input type="checkbox" id="eh" ${ui.edit.hideEmpty ? 'checked' : ''}> Hide empty lines</label>
        <span style="flex:1"></span><button class="btn small" data-add="cats">+ Add catalogue line</button>
      </div>
      <p class="muted" style="margin:0 0 8px">Type schedule, dispatched, ready and the day's plan. “Planned till date” is taken from the Daily plan tab (grey = calculated). Press Enter to move down a column.</p>
      <div class="table-wrap"><table class="edit"><thead><tr><th class="sticky-col">Catalogue no</th><th class="l">Family</th><th>Schedule</th><th>Planned till date</th><th>Dispatched</th><th>Ready for dispatch</th><th>Balance</th><th>Done vs plan</th>
      <th>Yesterday plan (assy)</th><th>Yesterday actual (assy)</th><th>Today fabrication</th><th>Today powder coat</th><th>Today assembly</th><th>Tomorrow assembly</th><th class="l">Show stoppers</th><th></th></tr></thead>
      <tbody>${body || '<tr><td colspan="16" class="empty">No lines match.</td></tr>'}</tbody></table></div></div>`;
  }

  function matrix(kind, d, rowsArr, valKey, extraCols) {
    const dates = d.plan.dates, stmt = d.meta.statementDate;
    const head = dates.map((x) => `<th class="heat ${x === stmt ? 'today' : ''} ${dow(x) === 'Sun' ? 'sun' : ''}">${dayNo(x)}<br><span class="muted" style="font-weight:400">${dow(x)}</span></th>`).join('');
    const body = rowsArr.map((r, i) => `<tr><td class="sticky-col">${inp(kind, i, 'cat', r.cat, { type: 'text', list: 'dl-cats', cls: 'w-cat', ph: 'Cat no' })}</td>
      ${extraCols.map((c) => `<td>${inp(kind, i, c, r[c], { type: 'text', cls: 'w-fam' })}</td>`).join('')}
      ${dv(`${kind}.${i}.total`)}${kind === 'plan' ? dv(`plan.${i}.tillDate`) : ''}
      ${dates.map((_, j) => `<td class="heat">${inp(kind, i, null, r[valKey][j], { j, cls: 'w-day', ph: '·' })}</td>`).join('')}
      <td><button class="x" data-del="${kind}" data-i="${i}">×</button></td></tr>`).join('');
    const foot = `<tr class="total"><td class="sticky-col">Total</td>${extraCols.map(() => '<td></td>').join('')}${dv(`${kind}.all`)}${kind === 'plan' ? '<td></td>' : ''}${dates.map((_, j) => dv(`${kind}.col.${j}`, 'heat')).join('')}<td></td></tr>`;
    return `<div class="table-wrap"><table class="edit"><thead><tr><th class="sticky-col">Catalogue no</th>${extraCols.map(() => '<th class="l">Item category</th>').join('')}<th>Total</th>${kind === 'plan' ? '<th>Plan till date</th>' : ''}${head}<th></th></tr></thead><tbody>${body}${foot}</tbody></table></div>`;
  }
  const tabPlan = (d) => `<div class="panel"><div class="filters">
      <button class="btn small" data-add="plan">+ Add row</button>
      <button class="btn small" data-add="planAll">+ Add all catalogue lines</button>
      <span class="muted">Enter the quantity planned for each day. Planned-till-date adds up days from the 1st to the statement date (${esc(d.meta.statementDate)}).</span></div>
      ${matrix('plan', d, d.plan.rows, 'daily', ['item'])}</div>`;
  const tabDisp = (d) => `<div class="panel"><div class="filters"><button class="btn small" data-add="disp">+ Add row</button>
      <span class="muted">Quantity dispatched per catalogue line per day. Use the Catalogue tab for the month total used in the KPIs.</span></div>
      ${matrix('disp', d, d.dispatch.rows, 'qty', [])}</div>`;

  function tabDaily(d) {
    const stmt = d.meta.statementDate, dates = d.trend.dates;
    const reason = (dt) => d.trend.reasons.filter((r) => r.date === dt).map((r) => r.text).join('; ');
    const body = dates.map((dt, i) => `<tr class="${dow(dt) === 'Sun' ? 'sunrow' : ''}"><td class="sticky-col ${dt === stmt ? 'today' : ''}">${dayNo(dt)} ${MON[+dt.slice(5, 7) - 1]} <span class="muted">${dow(dt)}</span></td>
      ${TREND_KEYS.map((k) => `<td>${inp('trend', i, k, trendRow(d, k).values[i])}</td>`).join('')}
      ${dv(`trend.${i}.tp`)}${dv(`trend.${i}.ta`)}${dv(`trend.${i}.cum`)}
      <td>${inp('trend', i, 'reason', reason(dt), { type: 'text', cls: 'w-note' })}</td></tr>`).join('');
    const foot = `<tr class="total"><td class="sticky-col">Total</td>${TREND_KEYS.map((k) => dv(`trend.col.${k}`)).join('')}<td></td><td></td><td></td><td></td></tr>`;
    return `<div class="panel"><p class="muted" style="margin:0 0 8px">Daily plan and actual output by family. Totals, cumulative and the dashboard charts are calculated.</p>
      <div class="table-wrap"><table class="edit"><thead><tr><th class="sticky-col">Date</th><th>SPN plan</th><th>SPN actual</th><th>TPN plan</th><th>TPN actual</th><th>PS plan</th><th>PS actual</th><th>Total plan</th><th>Total achieved</th><th>Cumulative achieved</th><th class="l">Reason for loss</th></tr></thead><tbody>${body}${foot}</tbody></table></div></div>`;
  }

  function tabZv(d) {
    const Z = d.zv;
    const body = Z.rows.map((r, i) => `<tr><td>${inp('zv', i, 'family', r.family, { type: 'text', list: 'dl-fams', cls: 'w-fam' })}</td>
      <td>${inp('zv', i, 'cat', r.cat, { type: 'text', list: 'dl-cats', cls: 'w-cat' })}</td><td>${inp('zv', i, 'desc', r.desc, { type: 'text', cls: 'w-note' })}</td>
      <td>${inp('zv', i, 'zv', r.zv)}</td>${Z.months.map((_, j) => `<td>${inp('zv', i, null, r.values[j], { j })}</td>`).join('')}
      <td><button class="x" data-del="zv" data-i="${i}">×</button></td></tr>`).join('');
    return `<div class="panel"><div class="filters"><button class="btn small" data-add="zv">+ Add row</button>
      <span class="muted">Forecast by catalogue line for the next three months.</span></div>
      <div class="table-wrap"><table class="edit"><thead><tr><th class="l">Family</th><th class="l">Catalogue no</th><th class="l">Description</th><th>ZV (open)</th>
      ${Z.months.map((m, j) => `<th><input type="month" class="cell" data-k="zvm" data-j="${j}" value="${esc(m)}"></th>`).join('')}<th></th></tr></thead><tbody>${body}</tbody></table></div></div>`;
  }

  function tabExp(d) {
    const E = d.exportDB;
    const body = E.rows.map((r, i) => `<tr>${E.headers.map((_, j) => `<td>${inp('exp', i, null, r[j] ?? '', { j, type: 'text', cls: j < 3 ? 'w-fam' : 'w-day2' })}</td>`).join('')}<td><button class="x" data-del="exp" data-i="${i}">×</button></td></tr>`).join('');
    return `<div class="panel"><div class="filters"><button class="btn small" data-add="exp">+ Add row</button><span class="muted">Free table: edit the headings and the values.</span></div>
      <div class="table-wrap"><table class="edit"><thead><tr>${E.headers.map((h, j) => `<th><input class="cell w-fam" type="text" data-k="exph" data-j="${j}" value="${esc(h)}"></th>`).join('')}<th></th></tr></thead><tbody>${body}</tbody></table></div></div>`;
  }

  /* ───────── main view ───────── */
  function view() {
    const d = ensureDraft();
    const t = ui.edit.tab;
    const inner = { info: tabInfo, cats: tabCats, plan: tabPlan, daily: tabDaily, disp: tabDisp, zv: tabZv, exp: tabExp }[t](d);
    const kp = (l, k) => `<div class="kpi"><div class="label">${l}</div><div class="value small" data-d="kpi.${k}"></div></div>`;
    const html = `
      <div class="notice good" style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center">
        <span><b>Manual entry.</b> You are editing a copy. Nothing changes for others until you press <b>Save to dashboard</b>. <span id="dirtyFlag" ${ui.dirty ? '' : 'hidden'}>● Unsaved changes</span></span>
        <span><button class="btn small" id="e-discard">Discard changes</button> <button class="btn primary small" id="e-save">Save to dashboard</button></span></div>
      <div class="grid kpis mini">${kp('Schedule', 'schedule')}${kp('Planned till date', 'planned')}${kp('Dispatched', 'dispatch')}${kp('Ready', 'ready')}${kp('Completion vs plan', 'pct')}${kp('Balance', 'bal')}${kp('Run rate / asking', 'run')}</div>
      <nav class="subtabs">${TABS.map(([k, l]) => `<a href="#edit" data-etab="${k}" class="${k === t ? 'active' : ''}">${l}</a>`).join('')}</nav>
      ${datalists(d)}${inner}`;
    return { html, after: refreshDerived };
  }

  /* ───────── events ───────── */
  const view$ = () => $('#view');
  const isEdit = () => ui.view === 'edit' && ui.draft;

  document.addEventListener('input', (e) => {
    if (!isEdit()) return;
    const el = e.target;
    if (el.id === 'eq') { ui.edit.q = el.value; rerender(); const n = $('#eq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); return; }
    if (!el.dataset.k) return;
    if (el.type === 'month' || el.type === 'date') return; // handled on change
    setVal(el);
  });

  document.addEventListener('change', (e) => {
    if (!isEdit()) return;
    const el = e.target, d = ui.draft;
    if (el.id === 'ef') { ui.edit.family = el.value; return rerender(); }
    if (el.id === 'eh') { ui.edit.hideEmpty = el.checked; return rerender(); }
    if (el.dataset.k === 'meta' && (el.type === 'month' || el.type === 'date' || el.dataset.f === 'workingDays')) {
      const f = el.dataset.f;
      if (f === 'month' && !el.value) return;
      d.meta[f] = f === 'workingDays' ? Math.max(1, +el.value || 26) : el.value;
      if (f === 'month') { if (!d.meta.statementDate.startsWith(el.value)) d.meta.statementDate = `${el.value}-01`; ensureShapes(d); }
      markDirty(); return rerender();
    }
    if (el.dataset.k === 'zvm') { d.zv.months[+el.dataset.j] = el.value; markDirty(); }
  });

  function setVal(el) {
    const { k, i, f, j } = el.dataset, d = ui.draft, v = el.value, n = +i;
    if (k === 'meta') d.meta[f] = v;
    else if (k === 'cat') d.cats[n][f] = el.type === 'number' ? num(v) : v;
    else if (k === 'plan') { const r = d.plan.rows[n]; if (j != null) r.daily[+j] = num0(v); else r[f] = v; }
    else if (k === 'disp') { const r = d.dispatch.rows[n]; if (j != null) r.qty[+j] = num0(v); else r[f] = v; }
    else if (k === 'trend') {
      if (f === 'reason') {
        const dt = d.trend.dates[n];
        d.trend.reasons = d.trend.reasons.filter((r) => r.date !== dt);
        if (v.trim()) d.trend.reasons.push({ date: dt, text: v.trim() });
      } else trendRow(d, f).values[n] = num0(v);
    } else if (k === 'zv') { const r = d.zv.rows[n]; if (j != null) r.values[+j] = num0(v); else r[f] = el.type === 'number' ? num0(v) : v; }
    else if (k === 'exp') d.exportDB.rows[n][+j] = v !== '' && isFinite(+v) ? +v : v;
    else if (k === 'exph') d.exportDB.headers[+j] = v;
    markDirty();
    refreshDerived();
  }

  function rerender() { ctx.render(); }

  document.addEventListener('click', async (e) => {
    if (!isEdit()) return;
    const t = e.target, d = ui.draft;
    const tab = t.closest('[data-etab]');
    if (tab) { e.preventDefault(); ui.edit.tab = tab.dataset.etab; return rerender(); }
    const add = t.dataset.add, del = t.dataset.del;
    if (add) {
      const L = d.plan.dates.length;
      if (add === 'cats') { d.cats.unshift({ cat: '', family: ui.edit.family || '', stoppers: '', _new: true, ...Object.fromEntries(CAT_NUM.map((k) => [k, null])) }); ui.edit.q = ''; }
      if (add === 'plan') d.plan.rows.push({ customer: 'LK', item: '', cat: '', desc: '', total: 0, tillDate: 0, daily: Array(L).fill(0) });
      if (add === 'planAll') {
        const have = new Set(d.plan.rows.map((r) => r.cat));
        d.cats.filter((c) => c.cat && !have.has(c.cat)).forEach((c) => d.plan.rows.push({ customer: 'LK', item: FAMILY_ITEM[c.family] || c.family, cat: c.cat, desc: '', total: 0, tillDate: 0, daily: Array(L).fill(0) }));
      }
      if (add === 'disp') d.dispatch.rows.push({ cat: '', qty: Array(L).fill(0) });
      if (add === 'zv') d.zv.rows.push({ family: '', cat: '', desc: '', zv: 0, values: d.zv.months.map(() => 0) });
      if (add === 'exp') d.exportDB.rows.push(d.exportDB.headers.map(() => ''));
      markDirty(); return rerender();
    }
    if (del) {
      if (!confirm('Remove this row?')) return;
      const i = +t.dataset.i;
      ({ cats: d.cats, plan: d.plan.rows, disp: d.dispatch.rows, zv: d.zv.rows, exp: d.exportDB.rows })[del].splice(i, 1);
      markDirty(); return rerender();
    }
    if (t.id === 'nm-go') {
      const ym = $('#nm-month').value, dt = $('#nm-date').value;
      if (!ym || !dt || !dt.startsWith(ym)) return toast('Pick a month and a statement date inside that month.', true);
      if (!confirm(`Replace the draft with a blank ${ym} (all quantities cleared)?`)) return;
      ui.draft = blankMonth(d, ym, dt); markDirty(); ui.edit.tab = 'cats'; return rerender();
    }
    if (t.id === 'e-discard') {
      if (ui.dirty && !confirm('Discard all unsaved changes?')) return;
      ui.draft = null; ui.dirty = false; return rerender();
    }
    if (t.id === 'e-save') return save();
  });

  // Enter = move to the same column in the next row
  document.addEventListener('keydown', (e) => {
    if (!isEdit() || e.key !== 'Enter' || !e.target.classList.contains('cell')) return;
    e.preventDefault();
    const td = e.target.closest('td'), tr = td.parentElement;
    const col = [...tr.children].indexOf(td);
    let next = tr.nextElementSibling;
    while (next && !next.children[col]?.querySelector('input.cell')) next = next.nextElementSibling;
    next?.children[col].querySelector('input.cell').focus();
  });

  async function save() {
    const d = JSON.parse(JSON.stringify(ui.draft));
    if (!d.meta.month || !d.meta.statementDate || !d.meta.statementDate.startsWith(d.meta.month)) return toast('Statement date must be inside the selected month (Report info tab).', true);
    d.cats = d.cats.filter((c) => c.cat.trim());
    d.cats.forEach((c) => { delete c._new; c.cat = c.cat.trim(); c.family = (c.family || '').trim(); });
    if (!d.cats.length) return toast('Add at least one catalogue line.', true);
    d.plan.rows = d.plan.rows.filter((r) => r.cat.trim());
    d.dispatch.rows = d.dispatch.rows.filter((r) => r.cat.trim() && r.qty.some(Boolean));
    d.zv.rows = d.zv.rows.filter((r) => r.cat.trim());
    d.exportDB.rows = d.exportDB.rows.filter((r) => r.some((v) => v !== '' && v != null));
    recompute(d);
    d.meta.sourceFile = 'Manual entry';
    d.meta.parsedAt = new Date().toISOString();
    d.sheetsUsed = { manual: 'Manual entry' };
    d.warnings = [];
    const btn = $('#e-save'); btn.disabled = true; btn.textContent = 'Saving…';
    try {
      await ui.store.save(d, 'Manual entry');
      ui.draft = null; ui.dirty = false; ui.isSeed = false;
      toast('Saved – dashboard updated ✓');
      location.hash = '#dashboard';
    } catch (err) {
      console.error(err);
      btn.disabled = false; btn.textContent = 'Save to dashboard';
      toast('Could not save: ' + (err.code || err.message) + (err.code === 'permission-denied' ? ' – publish firestore.rules in Firebase' : ''), true);
    }
  }

  window.addEventListener('beforeunload', (e) => { if (ui.dirty) { e.preventDefault(); e.returnValue = ''; } });
  return { view };
}

import { createStore } from './store.js';
import { parseWorkbook } from './parser.js';
import { initEditor } from './edit.js';

/* ───────────── helpers ───────────── */
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const fmt = (n) => (n == null || n === '' || Number.isNaN(n) ? '–' : nf.format(n));
const pct = (v, d = 1) => (v == null || !isFinite(v) ? '–' : (v * 100).toFixed(d) + '%');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLbl = (iso) => (iso ? `${+iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1]}` : '');
const monLbl = (ym) => `${MON[+ym.slice(5, 7) - 1]}-${ym.slice(2, 4)}`;
const longDate = (iso) => (iso ? `${+iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}` : '–');
const dow = (iso) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(iso + 'T12:00:00').getDay()];
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const numCell = (v, cls = '') => `<td class="${cls} ${v ? '' : 'zero'} ${v < 0 ? 'neg' : ''}">${v == null ? '–' : fmt(v)}</td>`;
const sum = (a) => a.reduce((s, x) => s + (x || 0), 0);

/* ───────────── state ───────────── */
const ui = { view: 'dashboard', data: null, rec: null, isSeed: false, store: null, pending: null, charts: [],
  cat: { q: '', family: '', active: true, sort: { key: 'schedule', dir: -1 } }, plan: { item: '', all: false } };
const VIEWS = { dashboard, catalogue, plan, trend, dispatch, forecast, edit: () => editor.view(), upload };

/* ───────────── derived data ───────────── */
function series(d) {
  const meta = d.meta;
  let dates, dTarget, dPlan, dAch;
  const S = d.summary, find = (rows, re) => Object.entries(rows).find(([k]) => re.test(k))?.[1];
  if (S) {
    dates = S.dates;
    dTarget = find(S.rows, /daily target/i)?.values || [];
    dPlan = find(S.rows, /daily plan/i)?.values || [];
    dAch = find(S.rows, /daily achiev/i)?.values || [];
  } else if (d.trend) {
    dates = d.trend.dates;
    const t = (re) => d.trend.rows.find((r) => re.test(r.label))?.values || [];
    dTarget = t(/^target$/i); dPlan = t(/total.*plan/i); dAch = t(/total.*achiev/i);
  } else return null;
  const cum = (a) => { let s = 0; return a.map((x) => (s += x || 0)); };
  const cTargetSheet = S && find(S.rows, /cum.*target/i)?.values;
  const cTarget = cTargetSheet?.length ? cTargetSheet : cum(dTarget);
  let last = dates.length - 1;
  if (meta.statementDate) { last = -1; dates.forEach((x, i) => { if (x <= meta.statementDate) last = i; }); }
  return { dates, dTarget, dPlan, dAch, cTarget, cPlan: cum(dPlan), cAch: cum(dAch), last };
}
function catStatus(c) {
  const done = (c.dispatch || 0) + (c.ready || 0);
  const vsPlan = c.planned > 0 ? done / c.planned : null;
  const vsSched = c.schedule > 0 ? done / c.schedule : null;
  let status = 'none', label = 'No schedule';
  if (c.schedule > 0 || c.planned > 0) {
    if (c.planned > 0) {
      if (vsPlan > 1.1) { status = 'good'; label = 'Ahead'; }
      else if (vsPlan >= 0.9) { status = 'good'; label = 'On track'; }
      else { status = vsPlan < 0.5 ? 'bad' : 'warn'; label = 'Behind'; }
    } else { status = 'none'; label = 'Not planned yet'; }
  }
  return { done, vsPlan, vsSched, status, label };
}
const isActive = (c) => ['schedule', 'planned', 'dispatch', 'ready', 'yPlan', 'yActual', 'tFab', 'tPC', 'tAsm', 'tmrw'].some((k) => c[k]);
const barCls = (v) => (v == null ? '' : v >= 0.9 ? 'good' : v >= 0.5 ? 'warn' : 'bad');
const bar = (v) => (v == null ? '<span class="muted">–</span>' :
  `<span class="bar ${barCls(v)}"><span>${pct(v, 0)}</span><i><b style="width:${Math.min(100, v * 100)}%"></b></i></span>`);

/* ───────────── chart helpers ───────────── */
function mkChart(el, cfg) {
  const ink = cssVar('--muted'), line = cssVar('--line');
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.color = ink;
  cfg.options = Object.assign({ responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false } }, cfg.options);
  cfg.options.scales = cfg.options.scales || {};
  cfg.options.scales.x = Object.assign({ grid: { display: false } }, cfg.options.scales.x);
  cfg.options.scales.y = Object.assign({ beginAtZero: true, grid: { color: line } }, cfg.options.scales.y);
  cfg.options.plugins = Object.assign({ legend: { position: 'bottom', labels: { boxWidth: 10, boxHeight: 10 } } }, cfg.options.plugins);
  ui.charts.push(new Chart(el, cfg));
}
const killCharts = () => { ui.charts.forEach((c) => c.destroy()); ui.charts = []; };

/* ───────────── views ───────────── */
function dashboard(d) {
  const m = d.meta, tot = d.families.find((f) => f.total) || {};
  const behind = m.runRate != null && m.askingRate != null && m.runRate < m.askingRate;
  const kpi = (label, value, sub = '', cls = '') => `<div class="kpi"><div class="label">${label}</div><div class="value">${value}</div><div class="sub ${cls}">${sub}</div></div>`;
  const stoppers = d.cats.filter((c) => c.stoppers);
  const fams = d.families.filter((f) => !f.total && (f.schedule || f.planned || f.dispatch || f.ready));

  const famRows = d.families.filter((f) => f.total || f.schedule || f.planned || f.dispatch || f.ready || f.tAsm).map((f) => {
    const done = (f.dispatch || 0) + (f.ready || 0), v = f.planned > 0 ? done / f.planned : null;
    return `<tr class="${f.total ? 'total' : ''}"><td>${esc(f.family)}</td>${numCell(f.schedule)}${numCell(f.planned)}${numCell(f.dispatch)}${numCell(f.ready)}<td>${bar(v)}</td>${numCell(f.bal)}${numCell(f.yPlan)}${numCell(f.yActual)}${numCell(f.tFab)}${numCell(f.tPC)}${numCell(f.tAsm)}${numCell(f.tmrw)}</tr>`;
  }).join('');

  const html = `
  <div class="grid kpis">
    ${kpi('Monthly schedule', fmt(tot.schedule), d.catLines?.schedule != null ? `${fmt(d.catLines.schedule)} catalogue lines` : '')}
    ${kpi('Planned till date', fmt(tot.planned), `Statement ${longDate(m.statementDate)}`)}
    ${kpi('Dispatched', fmt(tot.dispatch), `+ ${fmt(tot.ready)} ready for dispatch`)}
    ${kpi('Completion vs plan', pct(m.schedulePct ?? (tot.planned ? ((tot.dispatch || 0) + (tot.ready || 0)) / tot.planned : null)), '(dispatched + ready) ÷ planned till date')}
    ${kpi('Schedule adherence', pct(m.adherence), 'Catalogue lines within 90–110% of schedule')}
    ${kpi('Run rate / day', fmt(m.runRate), `Asking ${fmt(m.askingRate)} / day`, behind ? 'bad' : 'good')}
    ${kpi('Days completed', fmt(m.daysCompleted), m.pctDays != null ? `${pct(m.pctDays, 0)} of month` : '')}
    ${kpi('Balance to deliver', fmt(tot.bal), 'Schedule − dispatched − ready')}
  </div>
  <div class="grid two">
    <section class="panel"><h3>Cumulative output vs target</h3><div class="chart-wrap"><canvas id="ch-cum"></canvas></div></section>
    <section class="panel"><h3>Daily plan vs achieved</h3><div class="chart-wrap"><canvas id="ch-daily"></canvas></div></section>
  </div>
  <section class="panel"><h3>Family summary</h3>
    <div class="table-wrap"><table><thead><tr><th>Family</th><th>Schedule</th><th>Planned till date</th><th>Dispatched</th><th>Ready for dispatch</th><th>Done vs plan</th><th>Balance</th>
      <th>Yesterday plan (assy)</th><th>Yesterday actual (assy)</th><th>Today fabrication</th><th>Today powder coat</th><th>Today assembly</th><th>Tomorrow assembly</th></tr></thead>
      <tbody>${famRows}</tbody></table></div></section>
  <div class="grid two">
    <section class="panel"><h3>Planned vs done by family</h3><div class="chart-wrap"><canvas id="ch-fam"></canvas></div></section>
    <section class="panel"><h3>Show stoppers</h3>
      ${stoppers.length ? `<ul class="hist">${stoppers.map((c) => `<li><div><b>${esc(c.cat)}</b><br><span class="muted">${esc(c.family)}</span></div><div style="text-align:right">${esc(c.stoppers)}</div></li>`).join('')}</ul>`
        : '<div class="empty">No show stoppers reported.</div>'}
    </section>
  </div>`;
  return { html, after() {
    const s = series(d);
    if (s) {
      const cut = (a) => a.map((v, i) => (i <= s.last ? v : null));
      const labels = s.dates.map(dayLbl);
      mkChart($('#ch-cum'), { type: 'line', data: { labels, datasets: [
        { label: 'Target', data: s.cTarget, borderColor: cssVar('--c-tgt'), borderDash: [6, 4], pointRadius: 0, borderWidth: 2 },
        { label: 'Plan', data: cut(s.cPlan), borderColor: cssVar('--c-plan'), backgroundColor: cssVar('--c-plan'), pointRadius: 2, borderWidth: 2 },
        { label: 'Achieved', data: cut(s.cAch), borderColor: cssVar('--c-ach'), backgroundColor: cssVar('--c-ach'), pointRadius: 2, borderWidth: 2.5 }] },
        options: { scales: { x: { ticks: { maxTicksLimit: 10 } } } } });
      mkChart($('#ch-daily'), { type: 'bar', data: { labels: labels.slice(0, s.last + 1), datasets: [
        { label: 'Plan', data: s.dPlan.slice(0, s.last + 1), backgroundColor: cssVar('--c-plan'), borderRadius: 3 },
        { label: 'Achieved', data: s.dAch.slice(0, s.last + 1), backgroundColor: cssVar('--c-ach'), borderRadius: 3 },
        { label: 'Daily target', type: 'line', data: s.dTarget.slice(0, s.last + 1), borderColor: cssVar('--c-tgt'), borderDash: [6, 4], pointRadius: 0, borderWidth: 2 }] } });
    }
    mkChart($('#ch-fam'), { type: 'bar', data: { labels: fams.map((f) => f.family), datasets: [
      { label: 'Planned till date', data: fams.map((f) => f.planned), backgroundColor: cssVar('--c-plan'), borderRadius: 3 },
      { label: 'Dispatched + ready', data: fams.map((f) => (f.dispatch || 0) + (f.ready || 0)), backgroundColor: cssVar('--c-ach'), borderRadius: 3 }] } });
  } };
}

function catalogue(d) {
  const fams = [...new Set(d.cats.map((c) => c.family).filter(Boolean))];
  const html = `
  <section class="panel">
    <div class="filters">
      <input type="search" id="cq" placeholder="Search catalogue no…" value="${esc(ui.cat.q)}">
      <select id="cf"><option value="">All families</option>${fams.map((f) => `<option ${ui.cat.family === f ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select>
      <label><input type="checkbox" id="ca" ${ui.cat.active ? 'checked' : ''}> Hide lines with no activity</label>
      <span style="flex:1"></span><span id="ccount" class="muted"></span>
      <button class="btn small" id="ccsv">Download CSV</button>
    </div>
    <div id="cattable"></div>
    <p class="muted" style="margin:10px 0 0">“Done” = dispatched + ready for dispatch. Status compares done with planned-till-date (on track ≥ 90%).</p>
  </section>`;
  return { html, after() { drawCat(d); } };
}
const CAT_COLS = [
  ['cat', 'Catalogue no', 'l'], ['family', 'Family', 'l'], ['schedule', 'Schedule'], ['planned', 'Planned till date'], ['dispatch', 'Dispatched'],
  ['ready', 'Ready'], ['done', 'Done'], ['vsPlan', 'Done vs plan'], ['vsSched', 'Done vs schedule'], ['bal', 'Balance'], ['status', 'Status', 'l'],
  ['yPlan', 'Yday plan'], ['yActual', 'Yday actual'], ['tFab', 'Today fab'], ['tPC', 'Today PC'], ['tAsm', 'Today assy'], ['tmrw', 'Tmrw assy'], ['stoppers', 'Show stoppers', 'l'],
];
function catRows(d) {
  const f = ui.cat; const q = f.q.trim().toLowerCase();
  let rows = d.cats.map((c) => ({ ...c, ...catStatus(c) }));
  rows = rows.filter((c) => (!f.family || c.family === f.family) && (!q || c.cat.toLowerCase().includes(q)) && (!f.active || isActive(c)));
  const { key, dir } = f.sort;
  rows.sort((a, b) => {
    const x = a[key], y = b[key];
    if (typeof x === 'string' || typeof y === 'string') return String(x ?? '').localeCompare(String(y ?? '')) * dir;
    return ((x ?? -Infinity) - (y ?? -Infinity)) * dir;
  });
  return rows;
}
function drawCat(d) {
  const rows = catRows(d), { key, dir } = ui.cat.sort;
  const head = CAT_COLS.map(([k, l, c]) => `<th class="sortable ${c || ''} ${k === 'cat' ? 'sticky-col' : ''}" data-sort="${k}">${l}${k === key ? (dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('');
  const body = rows.map((c) => `<tr>${CAT_COLS.map(([k, , cl]) => {
    if (k === 'cat') return `<td class="sticky-col"><b>${esc(c.cat)}</b></td>`;
    if (k === 'family' || k === 'stoppers') return `<td class="l">${esc(c[k])}</td>`;
    if (k === 'status') return `<td class="l"><span class="chip ${c.status}">${c.label}</span></td>`;
    if (k === 'vsPlan' || k === 'vsSched') return `<td>${bar(c[k])}</td>`;
    return numCell(c[k], cl);
  }).join('')}</tr>`).join('');
  const t = (k) => sum(rows.map((r) => r[k]));
  const foot = `<tr class="total"><td class="sticky-col">Total (${rows.length})</td><td></td>${['schedule', 'planned', 'dispatch', 'ready', 'done'].map((k) => `<td>${fmt(t(k))}</td>`).join('')}<td>${pct(t('planned') ? t('done') / t('planned') : null)}</td><td>${pct(t('schedule') ? t('done') / t('schedule') : null)}</td><td>${fmt(t('bal'))}</td><td></td>${['yPlan', 'yActual', 'tFab', 'tPC', 'tAsm', 'tmrw'].map((k) => `<td>${fmt(t(k))}</td>`).join('')}<td></td></tr>`;
  $('#cattable').innerHTML = `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}${foot}</tbody></table></div>`;
  $('#ccount').textContent = `${rows.length} of ${d.cats.length} lines`;
}

function plan(d) {
  const P = d.plan;
  if (!P) return { html: '<div class="panel empty">No plan matrix found in the uploaded workbook.</div>' };
  const items = [...new Set(P.rows.map((r) => r.item).filter(Boolean))];
  const rows = P.rows.filter((r) => (!ui.plan.item || r.item === ui.plan.item) && (ui.plan.all || r.total || r.daily.some(Boolean)));
  const max = Math.max(1, ...rows.flatMap((r) => r.daily));
  const stmt = d.meta.statementDate;
  const colTot = P.dates.map((_, i) => sum(rows.map((r) => r.daily[i])));
  const head = P.dates.map((x) => `<th class="heat ${x === stmt ? 'today' : ''}" title="${dow(x)}">${dayLbl(x).split(' ')[0]}<br><span class="muted" style="font-weight:400">${dow(x)}</span></th>`).join('');
  const body = rows.map((r) => `<tr><td class="sticky-col"><b>${esc(r.cat)}</b><br><span class="muted">${esc(r.item)}</span></td>${numCell(r.total)}${numCell(r.tillDate)}${r.daily.map((v) =>
    `<td class="heat ${v ? '' : 'zero'}" style="${v ? `background:color-mix(in srgb,var(--accent) ${12 + Math.round(55 * v / max)}%,transparent)` : ''}">${v ? fmt(v) : '·'}</td>`).join('')}</tr>`).join('');
  const html = `<section class="panel">
    <div class="filters"><select id="pi"><option value="">All item categories</option>${items.map((i) => `<option ${ui.plan.item === i ? 'selected' : ''}>${esc(i)}</option>`).join('')}</select>
    <label><input type="checkbox" id="pall" ${ui.plan.all ? 'checked' : ''}> Show lines with no plan</label>
    <span class="muted">Plan month: ${esc(P.dates[0] ? monLbl(P.dates[0].slice(0, 7)) : '')} · underlined day = statement date</span></div>
    <div class="table-wrap"><table><thead><tr><th class="sticky-col">Catalogue no</th><th>Total plan</th><th>Plan till date</th>${head}</tr></thead>
    <tbody>${body}<tr class="total"><td class="sticky-col">Total</td><td>${fmt(sum(rows.map((r) => r.total)))}</td><td>${fmt(sum(rows.map((r) => r.tillDate)))}</td>${colTot.map((v) => `<td class="heat">${v ? fmt(v) : '·'}</td>`).join('')}</tr></tbody></table></div></section>`;
  return { html, after() {
    $('#pi').onchange = (e) => { ui.plan.item = e.target.value; render(); };
    $('#pall').onchange = (e) => { ui.plan.all = e.target.checked; render(); };
  } };
}

function trend(d) {
  const s = series(d), T = d.trend;
  if (!s && !T) return { html: '<div class="panel empty">No trend data found in the uploaded workbook.</div>' };
  const dates = (T?.dates || s.dates), stmt = d.meta.statementDate;
  const head = `<th class="sticky-col">Metric</th><th>Target</th>${dates.map((x) => `<th class="${x === stmt ? 'today' : ''}">${dayLbl(x).split(' ')[0]}<br><span class="muted" style="font-weight:400">${dow(x)}</span></th>`).join('')}`;
  const line = (label, target, vals, bold) => `<tr class="${bold ? 'total' : ''}"><td class="sticky-col">${esc(label)}</td>${numCell(target)}${dates.map((_, i) => numCell(vals[i])).join('')}</tr>`;
  const body = (T?.rows || []).map((r) => line(r.label, r.target, r.values, /total|cumm/i.test(r.label))).join('');
  const reasons = T?.reasons?.length ? `<ul class="hist">${T.reasons.map((r) => `<li><b>${r.date ? dayLbl(r.date) : ''}</b><span>${esc(r.text)}</span></li>`).join('')}</ul>` : '<div class="empty">No reasons for loss recorded.</div>';
  const html = `
  <section class="panel"><h3>Achieved by family per day</h3><div class="chart-wrap"><canvas id="ch-trend"></canvas></div></section>
  <section class="panel"><h3>Family-wise plan vs actual</h3><div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div></section>
  <section class="panel"><h3>Reasons for loss</h3>${reasons}</section>`;
  return { html, after() {
    if (!T) return;
    const last = (() => { let l = dates.length - 1; if (stmt) { l = -1; dates.forEach((x, i) => { if (x <= stmt) l = i; }); } return l; })();
    const act = T.rows.filter((r) => /actual/i.test(r.label) && !/total/i.test(r.label));
    const cols = [cssVar('--c-ach'), '#14a38b', '#9b6bd6', '#c2569a'];
    mkChart($('#ch-trend'), { type: 'bar', data: { labels: dates.slice(0, last + 1).map(dayLbl), datasets: [
      ...act.map((r, i) => ({ label: r.label.replace(/\s*-\s*actual/i, '').trim(), data: r.values.slice(0, last + 1), backgroundColor: cols[i % cols.length], stack: 'a', borderRadius: 2 })),
      ...(s ? [{ label: 'Plan (total)', type: 'line', data: s.dPlan.slice(0, last + 1), borderColor: cssVar('--c-plan'), pointRadius: 3, borderWidth: 2 }] : [])] },
      options: { scales: { x: { stacked: true }, y: { stacked: true } } } });
  } };
}

function dispatch(d) {
  const D = d.dispatch;
  if (!D || !D.rows.length || !D.rows.some((r) => r.qty.some(Boolean))) return { html: '<div class="panel empty">No dispatches recorded for this month in the workbook.</div>' };
  const colT = D.dates.map((_, i) => sum(D.rows.map((r) => r.qty[i])));
  const keep = D.dates.map((_, i) => i).filter((i) => colT[i]);
  const html = `<section class="panel"><h3>Dispatches by date – ${esc(monLbl(D.dates[0].slice(0, 7)))}</h3>
  <div class="table-wrap"><table><thead><tr><th>Catalogue no</th>${keep.map((i) => `<th>${dayLbl(D.dates[i])}</th>`).join('')}<th>Total</th></tr></thead><tbody>
  ${D.rows.map((r) => `<tr><td><b>${esc(r.cat)}</b></td>${keep.map((i) => numCell(r.qty[i])).join('')}<td><b>${fmt(sum(r.qty))}</b></td></tr>`).join('')}
  <tr class="total"><td>Total</td>${keep.map((i) => `<td>${fmt(colT[i])}</td>`).join('')}<td>${fmt(sum(colT))}</td></tr></tbody></table></div></section>`;
  return { html };
}

function forecast(d) {
  const Z = d.zv;
  let html = '';
  let after;
  if (Z) {
    const fams = [...new Set(Z.rows.map((r) => r.family))];
    const tots = (rows) => Z.months.map((_, i) => sum(rows.map((r) => r.values[i])));
    const body = fams.map((f) => {
      const rs = Z.rows.filter((r) => r.family === f);
      return `<tr class="total"><td colspan="2">${esc(f)}</td>${numCell(sum(rs.map((r) => r.zv)))}${tots(rs).map((v) => `<td>${fmt(v)}</td>`).join('')}</tr>` +
        rs.map((r) => `<tr><td><b>${esc(r.cat)}</b></td><td class="l muted">${esc(r.desc)}</td>${numCell(r.zv)}${r.values.map((v) => numCell(v)).join('')}</tr>`).join('');
    }).join('');
    html += `<section class="panel"><h3>Demand forecast by month (ZV)</h3><div class="chart-wrap"><canvas id="ch-zv"></canvas></div></section>
    <section class="panel"><h3>Catalogue-wise forecast</h3><div class="table-wrap"><table><thead><tr><th>Catalogue no</th><th class="l">Description</th><th>ZV (open)</th>${Z.months.map((m) => `<th>${monLbl(m)}</th>`).join('')}</tr></thead><tbody>${body}
    <tr class="total"><td colspan="2">Grand total</td>${numCell(sum(Z.rows.map((r) => r.zv)))}${tots(Z.rows).map((v) => `<td>${fmt(v)}</td>`).join('')}</tr></tbody></table></div></section>`;
    after = () => {
      const cols = [cssVar('--c-ach'), '#14a38b', '#d9822b', '#9b6bd6', '#c2569a'];
      mkChart($('#ch-zv'), { type: 'bar', data: { labels: Z.months.map(monLbl), datasets: fams.map((f, i) => ({
        label: f, data: tots(Z.rows.filter((r) => r.family === f)), backgroundColor: cols[i % cols.length], stack: 's' })) },
        options: { scales: { x: { stacked: true }, y: { stacked: true } } } });
    };
  } else html += '<div class="panel empty">No ZV forecast sheet found in the uploaded workbook.</div>';
  const E = d.exportDB;
  if (E && E.rows.length) html += `<section class="panel"><h3>Export DBs</h3><div class="table-wrap"><table><thead><tr>${E.headers.map((h, i) => `<th class="${i < 3 ? 'l' : ''}">${esc(h)}</th>`).join('')}</tr></thead><tbody>
    ${E.rows.map((r) => `<tr>${r.map((v, i) => (typeof v === 'number' ? numCell(v) : `<td class="l">${esc(v)}</td>`)).join('')}</tr>`).join('')}</tbody></table></div></section>`;
  return { html, after };
}

function upload() {
  const p = ui.pending, store = ui.store;
  const note = store.mode === 'local'
    ? `<div class="notice warn"><b>Local mode.</b> Firebase is not configured yet, so uploads are saved only in this browser. Follow the setup guide to share data with everyone.${store.reason ? ` (${esc(store.reason)})` : ''}</div>`
    : '<div class="notice good"><b>Connected to Firebase.</b> Publishing replaces the data everyone sees; the previous version is kept in history.</div>';
  let prev = '';
  if (p) {
    const { data: x, fileName } = p, t = x.families.find((f) => f.total) || {};
    prev = `<section class="panel preview"><h2>Preview – ${esc(fileName)}</h2>
      <dl><dt>Month sheet</dt><dd>${esc(x.meta.monthSheet || '–')}</dd><dt>Month</dt><dd>${x.meta.month ? monLbl(x.meta.month) : '–'}</dd>
      <dt>Statement date</dt><dd>${longDate(x.meta.statementDate)}</dd><dt>Monthly schedule</dt><dd>${fmt(t.schedule)}</dd>
      <dt>Dispatched / ready</dt><dd>${fmt(t.dispatch)} / ${fmt(t.ready)}</dd><dt>Catalogue lines</dt><dd>${x.cats.length}</dd>
      <dt>Plan rows / forecast rows</dt><dd>${x.plan?.rows.length ?? 0} / ${x.zv?.rows.length ?? 0}</dd>
      <dt>Sheets used</dt><dd>${esc(Object.values(x.sheetsUsed).join(', '))}</dd></dl>
      ${x.warnings.length ? `<div class="notice warn">${x.warnings.map(esc).join('<br>')}</div>` : ''}
      ${ui.data && ui.data.meta.month && x.meta.month && ui.data.meta.month !== x.meta.month ? `<div class="notice warn">This file is for <b>${monLbl(x.meta.month)}</b>; the dashboard currently shows <b>${monLbl(ui.data.meta.month)}</b>. Publishing will switch the dashboard to the new month.</div>` : ''}
      <button class="btn primary" id="publish">Publish to dashboard</button> <button class="btn" id="discard">Discard</button></section>`;
  }
  const html = `${note}
  <section class="panel"><h2>Update data from Excel</h2>
    <label class="drop" id="drop" for="file" style="display:block;cursor:pointer">
      <p><b>Drop the daily DPR .xlsx here</b> or click to choose</p>
      <p class="muted">Use the same workbook format (month sheet, Dec Plan, Trend Summary, ZV…). Hidden old-month sheets are ignored. Nothing is uploaded until you press Publish.</p>
      <input type="file" id="file" accept=".xlsx,.xlsm,.xls" hidden>
    </label></section>
  ${prev}
  <section class="panel"><h2>Upload history</h2><ul class="hist" id="hist"><li class="muted">Loading…</li></ul></section>`;
  return { html, after() {
    const drop = $('#drop'), input = $('#file');
    input.onchange = () => input.files[0] && handleFile(input.files[0]);
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', (e) => e.dataTransfer.files[0] && handleFile(e.dataTransfer.files[0]));
    $('#publish')?.addEventListener('click', publish);
    $('#discard')?.addEventListener('click', () => { ui.pending = null; render(); });
    loadHistory();
  } };
}

/* ───────────── upload actions ───────────── */
async function handleFile(file) {
  try {
    if (typeof XLSX === 'undefined') throw new Error('Excel reader failed to load (check your internet connection).');
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array', cellDates: true });
    const data = parseWorkbook(XLSX, wb, file.name);
    if (!data.cats.length) throw new Error("Could not find the 'CAT No' catalogue table. Is this the DPR workbook?");
    ui.pending = { data, fileName: file.name };
    render();
  } catch (e) {
    console.error(e);
    toast('⚠ ' + (e.message || e), true);
  }
}
async function publish() {
  const btn = $('#publish'); btn.disabled = true; btn.textContent = 'Publishing…';
  try {
    await ui.store.save(ui.pending.data, ui.pending.fileName);
    ui.pending = null; ui.isSeed = false;
    toast('Dashboard updated ✓');
    location.hash = '#dashboard';
  } catch (e) {
    console.error(e);
    btn.disabled = false; btn.textContent = 'Publish to dashboard';
    toast('Could not save: ' + (e.code || e.message) + (e.code === 'permission-denied' ? ' – deploy firestore.rules' : ''), true);
  }
}
async function loadHistory() {
  const el = $('#hist'); if (!el) return;
  try {
    const items = await ui.store.history();
    if (!items.length) { el.innerHTML = '<li class="muted">No uploads yet.</li>'; return; }
    el.innerHTML = items.map((h, i) => `<li><div><b>${esc(h.sourceFile || 'upload')}</b><br><span class="muted">${h.month ? monLbl(h.month) + ' · ' : ''}${h.rowCount} lines · ${h.updatedAt ? h.updatedAt.toLocaleString() : ''}</span></div><button class="btn small" data-restore="${i}">Restore</button></li>`).join('');
    el.onclick = async (e) => {
      const i = e.target.dataset.restore; if (i == null) return;
      await ui.store.restore(items[i]); toast('Restored ✓'); location.hash = '#dashboard';
    };
  } catch (e) {
    el.innerHTML = `<li class="muted">History unavailable (${esc(e.code || e.message)}).</li>`;
  }
}
let toastT;
function toast(msg, bad) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false; t.style.background = bad ? 'var(--bad)' : '';
  clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 4500);
}

/* ───────────── render / boot ───────────── */
const editor = initEditor({ ui, $, esc, fmt, pct, render, toast });
function render() {
  killCharts();
  const d = ui.data, view = $('#view');
  document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#' + ui.view));
  if (!d) { view.innerHTML = '<div class="panel empty">Loading data…</div>'; return; }
  const m = d.meta;
  $('#title').textContent = `${m.company || 'Daily Production Report'} – DPR`;
  $('#subtitle').textContent = `${m.month ? monLbl(m.month) : ''} · statement ${longDate(m.statementDate)} · ${ui.isSeed ? 'bundled sample data – upload your Excel to replace it' : `updated ${ui.rec?.updatedAt ? ui.rec.updatedAt.toLocaleString() : ''} from ${esc(ui.rec?.sourceFile || '')}`}`;
  const badge = $('#modeBadge');
  badge.className = 'badge ' + ui.store.mode;
  badge.textContent = ui.store.mode === 'cloud' ? '● Live (Firebase)' : '● Local mode';
  badge.title = ui.store.mode === 'cloud' ? 'Shared with everyone via Firebase' : 'Saved in this browser only – configure Firebase to share';
  const out = (VIEWS[ui.view] || dashboard)(d);
  view.innerHTML = out.html;
  out.after?.();
}
function onHash() {
  const v = location.hash.slice(1);
  ui.view = VIEWS[v] ? v : 'dashboard';
  render();
  window.scrollTo(0, 0);
}
document.addEventListener('input', (e) => {
  if (!ui.data || ui.view !== 'catalogue') return;
  if (e.target.id === 'cq') { ui.cat.q = e.target.value; drawCat(ui.data); }
});
document.addEventListener('change', (e) => {
  if (!ui.data || ui.view !== 'catalogue') return;
  if (e.target.id === 'cf') { ui.cat.family = e.target.value; drawCat(ui.data); }
  if (e.target.id === 'ca') { ui.cat.active = e.target.checked; drawCat(ui.data); }
});
document.addEventListener('click', (e) => {
  if (!ui.data || ui.view !== 'catalogue') return;
  const th = e.target.closest('th[data-sort]');
  if (th) {
    const k = th.dataset.sort, s = ui.cat.sort;
    ui.cat.sort = { key: k, dir: s.key === k ? -s.dir : (k === 'cat' || k === 'family' || k === 'status' ? 1 : -1) };
    drawCat(ui.data);
  }
  if (e.target.id === 'ccsv') {
    const rows = catRows(ui.data);
    const csv = [CAT_COLS.map((c) => c[1]).join(','), ...rows.map((r) => CAT_COLS.map(([k]) => {
      const v = k === 'status' ? r.label : r[k]; return typeof v === 'string' ? `"${v.replace(/"/g, '""')}"` : (v ?? '');
    }).join(','))].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'catalogue-status.csv'; a.click();
  }
});
window.addEventListener('hashchange', onHash);

(async function boot() {
  try {
    ui.store = await createStore();
    const seed = await fetch('data/seed.json').then((r) => r.json()).catch(() => null);
    ui.store.subscribe((rec) => {
      if (rec) { ui.rec = rec; ui.data = rec.data; ui.isSeed = false; }
      else if (seed) { ui.rec = null; ui.data = seed; ui.isSeed = true; }
      else { ui.data = null; }
      render();
    }, (err) => { console.error(err); toast('Cannot read Firebase: ' + (err.code || err.message), true); });
    onHash();
  } catch (e) {
    console.error(e);
    $('#view').innerHTML = `<div class="notice bad">Failed to start: ${esc(e.message || e)}</div>`;
  }
})();

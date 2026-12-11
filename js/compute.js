// Calculation rules of the DPR workbook, re-implemented so data typed in by hand
// produces the same derived numbers (family totals, balances, run rate, summary...).
// Pure functions, no DOM: used by the editor and by tests.

const pad = (n) => String(n).padStart(2, '0');
const sum = (a) => a.reduce((s, x) => s + (x || 0), 0);

export const FAMILY_ITEM = { 'SPN DB': 'LK SPN', 'TPN DB': 'LK TPN', 'Phase Selector DB': 'LK PS' };
export const CAT_NUM = ['schedule', 'planned', 'dispatch', 'ready', 'yPlan', 'yActual', 'tFab', 'tPC', 'tAsm', 'tmrw'];
const SIX = [
  ['spnPlan', /^spn.*plan/i, 'SPN - Plan'], ['spnAct', /^spn.*act/i, 'SPN - Actual'],
  ['tpnPlan', /^tpn.*plan/i, 'TPN - Plan'], ['tpnAct', /^tpn.*act/i, 'TPN - Actual'],
  ['psPlan', /^ps.*plan/i, 'PS - Plan'], ['psAct', /^ps.*act/i, 'PS - Actual'],
];

export function monthDates(ym) {
  const [y, m] = ym.split('-').map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${y}-${pad(m)}-${pad(i + 1)}`);
}
export function addMonths(ym, k) {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + k;
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`;
}
const remap = (oldDates, arr, newDates) =>
  newDates.map((dt) => { const i = (oldDates || []).indexOf(dt); return i >= 0 ? arr[i] || 0 : 0; });

export function trendRow(d, key) {
  const [, re] = SIX.find((s) => s[0] === key);
  return d.trend.rows.find((r) => re.test(r.label));
}
export const TREND_KEYS = SIX.map((s) => s[0]);

/** Make sure every structure exists and is aligned to the days of d.meta.month. */
export function ensureShapes(d) {
  const m = (d.meta = d.meta || {});
  if (!m.month) m.month = (m.statementDate || new Date().toISOString()).slice(0, 7);
  if (!m.statementDate) m.statementDate = `${m.month}-01`;
  m.workingDays = m.workingDays || 26;
  d.cats = d.cats || [];
  d.families = d.families || [];
  const dates = monthDates(m.month);

  d.plan = d.plan || { dates: [], rows: [] };
  d.plan.rows.forEach((r) => { r.daily = remap(d.plan.dates, r.daily || [], dates); r.customer = r.customer || 'LK'; });
  d.plan.dates = dates;

  d.dispatch = d.dispatch || { dates: [], rows: [] };
  d.dispatch.rows.forEach((r) => { r.qty = remap(d.dispatch.dates, r.qty || [], dates); });
  d.dispatch.dates = dates;

  d.trend = d.trend || { dates: [], rows: [], reasons: [] };
  const old = d.trend.dates || [];
  const rows = SIX.map(([, re, label]) => {
    const r = d.trend.rows.find((x) => re.test(x.label));
    return { label: r ? r.label : label, target: r ? r.target : null, values: remap(old, r ? r.values.map((v) => v || 0) : [], dates) };
  });
  d.trend.rows = rows;
  d.trend.dates = dates;
  d.trend.reasons = d.trend.reasons || [];

  d.zv = d.zv || { months: [], rows: [] };
  if (!d.zv.months.length) d.zv.months = [m.month, addMonths(m.month, 1), addMonths(m.month, 2)];
  d.zv.rows.forEach((r) => { while (r.values.length < d.zv.months.length) r.values.push(0); });

  d.exportDB = d.exportDB || { headers: ['DB Family', 'Cat no.', 'Description', 'ZV', m.month, addMonths(m.month, 1), 'Difference'], rows: [] };
  return recompute(d);
}

function agg(cats, name, total) {
  const o = { family: name, cat: '', total: !!total, stoppers: '' };
  for (const k of ['schedule', 'planned', 'dispatch', 'ready', 'bal', 'yPlan', 'yActual', 'tFab', 'tPC', 'tAsm', 'tmrw']) o[k] = sum(cats.map((c) => c[k]));
  const J = cats.filter((c) => c.schedule > 0).length, I = sum(cats.map((c) => c.adh));
  o.pct = o.planned > 0 ? (o.dispatch + o.ready) / o.planned : null;
  o.adh = J > 0 ? I / J : null;
  o._J = J; o._I = I;
  return o;
}

/** Recalculate every derived number from the raw entries. Mutates and returns d. */
export function recompute(d) {
  const m = d.meta;
  m.workingDays = m.workingDays || 26;
  const dates = monthDates(m.month);
  const ms = `${m.month}-01`, stmt = m.statementDate;
  const inRange = (dt) => dt >= ms && (!stmt || dt <= stmt);

  // plan matrix -> totals + "planned till date"
  const pmap = new Map();
  for (const r of d.plan.rows) {
    r.total = sum(r.daily);
    r.tillDate = sum(r.daily.filter((_, i) => inRange(d.plan.dates[i])));
    if (r.cat && !pmap.has(r.cat)) pmap.set(r.cat, r);
  }
  // catalogue lines
  for (const c of d.cats) {
    for (const k of CAT_NUM) if (c[k] === undefined) c[k] = null;
    const pr = pmap.get(c.cat);
    if (pr) c.planned = pr.tillDate;
    const sched = c.schedule || 0, done = (c.dispatch || 0) + (c.ready || 0);
    c.bal = sched - done;
    c.pct = sched > 0 ? done / sched : null;
    c.adh = sched > 0 && c.pct >= 0.9 && c.pct <= 1.1 ? 1 : 0;
  }
  // families + total
  const names = d.families.filter((f) => !f.total).map((f) => f.family);
  d.cats.forEach((c) => { if (c.family && !names.includes(c.family)) names.push(c.family); });
  const fams = names.map((n) => agg(d.cats.filter((c) => c.family === n), n, false));
  const tot = agg(d.cats, 'Total', true);
  d.families = [...fams, tot];
  d.catLines = { schedule: tot._J, dispatch: tot._I, bal: tot._J - tot._I };
  d.families.forEach((f) => { delete f._J; delete f._I; });
  d.catTotal = { ...tot, cat: 'Total' };

  // header KPIs (same formulas as the sheet)
  const day = stmt ? +stmt.slice(8, 10) : 0;
  const done = tot.dispatch + tot.ready;
  m.daysCompleted = day;
  m.pctDays = day / 25;
  m.schedulePct = tot.pct;
  m.adherence = tot.adh;
  m.runRate = day > 0 ? Math.round((done / day) * 10) / 10 : null;
  m.askingRate = Math.round((tot.bal / Math.max(1, m.workingDays - day)) * 10) / 10;
  const prev = new Date(Date.UTC(+m.month.slice(0, 4), +m.month.slice(5, 7) - 1, 0));
  m.monthStart = `${prev.getUTCFullYear()}-${pad(prev.getUTCMonth() + 1)}-${pad(prev.getUTCDate())}`;

  // daily trend + summary
  const famSched = (re) => sum(fams.filter((f) => re.test(f.family)).map((f) => f.schedule));
  const six = SIX.map(([key, re, label]) => {
    const r = d.trend.rows.find((x) => re.test(x.label)) || { label, values: [] };
    return { label: r.label, values: remap(d.trend.dates, r.values, dates) };
  });
  six[0].target = six[1].target = famSched(/^spn/i);
  six[2].target = six[3].target = famSched(/^tpn/i);
  six[4].target = six[5].target = famSched(/phase|^ps/i);
  const tp = dates.map((_, i) => six[0].values[i] + six[2].values[i] + six[4].values[i]);
  const ta = dates.map((_, i) => six[1].values[i] + six[3].values[i] + six[5].values[i]);
  const dayT = Math.round(tot.schedule / 26);
  const dTarget = dates.map(() => dayT);
  const cum = (a) => { let s = 0; return a.map((x) => (s += x)); };
  const cT = dates.map((_, i) => Math.min(tot.schedule, dayT * (i + 1)));
  d.trend.dates = dates;
  d.trend.rows = [...six,
    { label: 'Target', target: tot.schedule, values: dTarget },
    { label: 'Total - Plan', target: null, values: tp },
    { label: 'Total - Achieved', target: null, values: ta },
    { label: 'Cummilative', target: null, values: cum(ta) },
    { label: 'Target', target: tot.schedule, values: cT }];
  d.summary = { dates, rows: {
    'Daily Target': { target: tot.schedule, values: dTarget },
    'Daily Plan': { target: null, values: tp },
    'Daily Achieved': { target: null, values: ta },
    'Cummilative Target': { target: null, values: cT },
    'Cummilative Plan': { target: null, values: cum(tp) },
    'Cummilative Achieved': { target: null, values: cum(ta) } } };
  return d;
}

/** New month: keep catalogue/plan/forecast lines, clear every number. */
export function blankMonth(src, ym, stmt) {
  const d = JSON.parse(JSON.stringify(src));
  d.meta = { ...d.meta, month: ym, statementDate: stmt || `${ym}-01`, sourceFile: 'Manual entry' };
  d.cats.forEach((c) => { for (const k of CAT_NUM) c[k] = null; c.stoppers = ''; });
  d.plan = { dates: d.plan?.dates || [], rows: (d.plan?.rows || []).map((r) => ({ ...r, daily: r.daily.map(() => 0) })) };
  d.dispatch = { dates: [], rows: [] };
  d.trend = { dates: [], rows: [], reasons: [] };
  d.zv = { months: [ym, addMonths(ym, 1), addMonths(ym, 2)], rows: (d.zv?.rows || []).map((r) => ({ ...r, zv: 0, values: r.values.map(() => 0) })) };
  d.exportDB = d.exportDB ? { headers: d.exportDB.headers.map((h, i) => (i >= 4 && i < d.exportDB.headers.length - 1 ? [ym, addMonths(ym, 1)][i - 4] || h : h)), rows: d.exportDB.rows.map((r) => r.map((v) => (typeof v === 'number' ? 0 : v))) } : null;
  return ensureShapes(d);
}

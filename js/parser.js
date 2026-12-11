// Pure Excel -> JSON parser for the NMD DPR workbook.
// Works in the browser (SheetJS global) and in Node (tests): pass the XLSX object in.
// It finds every table by its header text, not by fixed cell addresses, so small
// layout shifts (an extra row/column) do not break an upload.

const pad = (n) => String(n).padStart(2, '0');
const clean = (s) =>
  String(s ?? '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
const txt = (v) => (v == null ? '' : String(v).trim());
const num = (v) => {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && isFinite(+v)) return +v;
  return null;
};

/** Date / "YYYY-MM-DD" string -> "YYYY-MM-DD" (timezone safe), else null */
export function toIso(v) {
  if (v instanceof Date && !isNaN(v)) {
    const t = new Date(v.getTime() + 12 * 3600 * 1000); // absorb SheetJS sub-minute / tz drift
    return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  }
  if (typeof v === 'string') {
    const m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  }
  return null;
}

function grid(XLSX, ws) {
  if (!ws || !ws['!ref']) return [];
  const r = XLSX.utils.decode_range(ws['!ref']);
  r.s.r = 0; r.s.c = 0; // always index from A1
  ws['!ref'] = XLSX.utils.encode_range(r);
  return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true });
}

function findHeader(g, label, maxRows = 60) {
  for (let r = 0; r < Math.min(g.length, maxRows); r++) {
    const row = g[r] || [];
    for (let c = 0; c < row.length; c++) if (clean(row[c]) === label) return { r, c };
  }
  return null;
}

function labelValue(g, label, maxRows = 10) {
  for (let r = 0; r < Math.min(g.length, maxRows); r++) {
    const row = g[r] || [];
    for (let c = 0; c < row.length; c++) {
      if (clean(row[c]) === label) {
        for (let k = c + 1; k < row.length; k++) if (row[k] != null && row[k] !== '') return row[k];
      }
    }
  }
  return null;
}

function colKey(h) {
  if (!h) return null;
  if (h === 'cat no') return 'cat';
  if (h === 'family') return 'family';
  if (h === 'schedule') return 'schedule';
  if (h.startsWith('planned till')) return 'planned';
  if (h.startsWith('ready for')) return 'ready';
  if (h.startsWith('%')) return 'pct';
  if (h.includes('adherence')) return 'adh';
  if (h === 'dispatch') return 'dispatch';
  if (h === 'bal') return 'bal';
  if (h.startsWith("yesterday's planned")) return 'yPlan';
  if (h.startsWith("yesterday's actual")) return 'yActual';
  if (h.startsWith("today's planned fabrication")) return 'tFab';
  if (h.startsWith("today's planned powder")) return 'tPC';
  if (h.startsWith("today's planned assembly")) return 'tAsm';
  if (h.startsWith("tomorrow's planned")) return 'tmrw';
  if (h.startsWith('show stopper')) return 'stoppers';
  return null;
}

function rowObj(row, map) {
  const o = {};
  for (const [key, idx] of Object.entries(map)) {
    o[key] = key === 'cat' || key === 'family' || key === 'stoppers' ? txt(row[idx]) : num(row[idx]);
  }
  return o;
}

function pick(cands) {
  // visible sheets first; among equals prefer the later one in the workbook
  const vis = cands.filter((c) => !c.s.hidden);
  const pool = vis.length ? vis : cands;
  return pool[pool.length - 1] || null;
}

export function parseWorkbook(XLSX, wb, sourceFile = '') {
  const warnings = [];
  const sheets = wb.SheetNames.map((name, i) => ({
    name,
    hidden: !!(wb.Workbook && wb.Workbook.Sheets && wb.Workbook.Sheets[i] && wb.Workbook.Sheets[i].Hidden),
    ws: wb.Sheets[name],
  }));
  const cache = new Map();
  const G = (s) => {
    if (!cache.has(s.name)) cache.set(s.name, grid(XLSX, s.ws));
    return cache.get(s.name);
  };
  const out = {
    version: 1,
    meta: { sourceFile, parsedAt: new Date().toISOString() },
    families: [], catLines: null, cats: [], catTotal: null,
    summary: null, trend: null, plan: null, zv: null, exportDB: null, dispatch: null,
    sheetsUsed: {},
  };

  // ---------- 1. Month sheet (CAT No table) ----------
  const skip = /dispatch|trend|plan|^zv|export|rework|reject|launch/i;
  const monthCands = [];
  for (const s of sheets) {
    if (skip.test(s.name)) continue;
    const g = G(s);
    const h = findHeader(g, 'cat no', 30);
    if (!h) continue;
    let d = null;
    for (let r = 0; r < 4 && !d; r++) for (const v of g[r] || []) if (!d && toIso(v)) d = toIso(v);
    monthCands.push({ s, g, h, d: d || '' });
  }
  monthCands.sort((a, b) => (a.s.hidden - b.s.hidden) || (b.d > a.d ? 1 : b.d < a.d ? -1 : 0));
  const mc = monthCands[0];
  if (!mc) {
    warnings.push("No month sheet with a 'CAT No' table was found (e.g. 'Dec-26').");
  } else {
    const { g, h, s } = mc;
    out.sheetsUsed.month = s.name;
    const m = out.meta;
    m.monthSheet = s.name;
    m.month = mc.d ? mc.d.slice(0, 7) : null;
    m.monthStart = toIso(labelValue(g, 'month start date'));
    m.statementDate = toIso(labelValue(g, 'statement date'));
    m.daysCompleted = num(labelValue(g, 'days completed'));
    m.pctDays = num(labelValue(g, '% days completed'));
    m.schedulePct = num(labelValue(g, '% schedule completion'));
    m.adherence = num(labelValue(g, 'schedule adherence'));
    m.runRate = num(labelValue(g, 'present run rate'));
    m.askingRate = num(labelValue(g, 'asking rate'));
    for (const v of g[1] || []) if (typeof v === 'string' && v.trim()) { m.company = v.trim(); break; }

    const mapFor = (hr) => {
      const map = {};
      (g[hr] || []).forEach((v, i) => { const k = colKey(clean(v)); if (k && !(k in map)) map[k] = i; });
      return map;
    };
    // family summary table
    const fm = mapFor(h.r);
    if (fm.family == null) fm.family = h.c + 1;
    let r = h.r + 1;
    for (; r < g.length; r++) {
      const row = g[r] || [];
      if (clean(row[h.c]) === 'cat no') break;
      const fam = txt(row[fm.family]);
      if (clean(fam).startsWith('cat lines')) {
        out.catLines = { schedule: num(row[fm.schedule]), dispatch: num(row[fm.dispatch]), bal: num(row[fm.bal]) };
        continue;
      }
      if (!fam) continue;
      const o = rowObj(row, fm);
      o.family = fam;
      o.cat = '';
      o.total = clean(fam) === 'total';
      out.families.push(o);
    }
    // catalogue table
    if (r < g.length) {
      const cm = mapFor(r);
      for (let k = r + 1; k < g.length; k++) {
        const row = g[k] || [];
        const code = txt(row[cm.cat]);
        if (!code) continue;
        const o = rowObj(row, cm);
        if (clean(code) === 'total') { out.catTotal = o; break; }
        out.cats.push(o);
      }
    } else warnings.push('Catalogue-wise table not found below the family summary.');
  }

  // ---------- 2. Daily summary ("Particular" table) ----------
  const sumC = sheets.filter((s) => /summ[ae]ry/i.test(s.name) && findHeader(G(s), 'particular', 10));
  const sm = pick(sumC.map((s) => ({ s })));
  if (sm) {
    out.sheetsUsed.summary = sm.s.name;
    const g = G(sm.s);
    const h = findHeader(g, 'particular', 10);
    const hdr = g[h.r] || [];
    const idx = [], dates = [];
    hdr.forEach((v, i) => { const d = toIso(v); if (d) { idx.push(i); dates.push(d); } });
    const rows = {};
    for (let r = h.r + 1; r < g.length; r++) {
      const row = g[r] || [];
      const label = txt(row[h.c]);
      if (!label) continue;
      rows[label] = { target: num(row[h.c + 1]), values: idx.map((i) => num(row[i])) };
    }
    out.summary = { dates, rows };
  }

  // ---------- 3. Trend (family-wise plan vs actual) ----------
  const trC = sheets.filter((s) => /trend/i.test(s.name) && findHeader(G(s), 'date', 60));
  const tr = pick(trC.map((s) => ({ s })));
  if (tr) {
    out.sheetsUsed.trend = tr.s.name;
    const g = G(tr.s);
    const h = findHeader(g, 'date', 60);
    const idx = [], dates = [];
    (g[h.r] || []).forEach((v, i) => { const d = toIso(v); if (d) { idx.push(i); dates.push(d); } });
    const rows = [], reasons = [];
    let inReasons = false;
    for (let r = h.r + 1; r < g.length; r++) {
      const row = g[r] || [];
      const label = txt(row[h.c]);
      if (clean(label).startsWith('reasons')) { inReasons = true; continue; }
      if (inReasons) {
        idx.forEach((ci, k) => { const t = txt(row[ci]); if (t) reasons.push({ date: dates[k], text: t }); });
        if (label) reasons.push({ date: '', text: label });
        continue;
      }
      if (!label) continue;
      rows.push({ label, target: num(row[h.c + 1]), values: idx.map((i) => num(row[i])) });
    }
    out.trend = { dates, rows, reasons };
  }

  // ---------- 4. Plan matrix (Customer Category table) ----------
  const plC = sheets.filter((s) => /plan/i.test(s.name) && findHeader(G(s), 'customer category', 10));
  const pl = pick(plC.map((s) => ({ s })));
  if (pl) {
    out.sheetsUsed.plan = pl.s.name;
    const g = G(pl.s);
    const h = findHeader(g, 'customer category', 10);
    const hdr = g[h.r] || [];
    const find = (label) => hdr.findIndex((v) => clean(v) === label);
    const cCust = h.c, cItem = find('item category'), cCat = find('part code'),
      cDesc = find('description'), cTot = find('total plan qty'), cTill = find('plan till date');
    const idx = [], dates = [];
    hdr.forEach((v, i) => { const d = toIso(v); if (d) { idx.push(i); dates.push(d); } });
    const rows = [];
    for (let r = h.r + 1; r < g.length; r++) {
      const row = g[r] || [];
      const cat = txt(row[cCat]);
      if (!cat) continue;
      rows.push({
        customer: txt(row[cCust]), item: txt(row[cItem]), cat, desc: txt(row[cDesc]),
        total: num(row[cTot]) || 0, tillDate: num(row[cTill]) || 0,
        daily: idx.map((i) => num(row[i]) || 0),
      });
    }
    out.plan = { dates, rows };
  }

  // ---------- 5. ZV forecast ----------
  const zvC = sheets.filter((s) => /^zv/i.test(s.name) && findHeader(G(s), 'db family', 10));
  const zv = pick(zvC.map((s) => ({ s })));
  if (zv) {
    out.sheetsUsed.zv = zv.s.name;
    const g = G(zv.s);
    const h = findHeader(g, 'db family', 10);
    const hdr = g[h.r] || [];
    const cCat = hdr.findIndex((v) => clean(v) === 'cat no.' || clean(v) === 'cat no');
    const cDesc = hdr.findIndex((v) => clean(v) === 'description');
    const cZv = hdr.findIndex((v) => clean(v) === 'zv');
    const idx = [], months = [];
    hdr.forEach((v, i) => { const d = toIso(v); if (d) { idx.push(i); months.push(d.slice(0, 7)); } });
    const rows = [];
    for (let r = h.r + 1; r < g.length; r++) {
      const row = g[r] || [];
      const cat = txt(row[cCat]);
      if (!cat) continue;
      rows.push({
        family: txt(row[h.c]), cat, desc: txt(row[cDesc]), zv: num(row[cZv]) || 0,
        values: idx.map((i) => num(row[i]) || 0),
      });
    }
    out.zv = { months, rows };
  }

  // ---------- 6. Export DBs ----------
  const exC = sheets.filter((s) => /export/i.test(s.name) && findHeader(G(s), 'db family', 10));
  const ex = pick(exC.map((s) => ({ s })));
  if (ex) {
    out.sheetsUsed.exportDB = ex.s.name;
    const g = G(ex.s);
    const h = findHeader(g, 'db family', 10);
    const hdr = g[h.r] || [];
    const cols = [];
    hdr.forEach((v, i) => { if (v != null && v !== '') cols.push({ i, label: toIso(v) ? toIso(v).slice(0, 7) : txt(v) }); });
    const rows = [];
    for (let r = h.r + 1; r < g.length; r++) {
      const row = g[r] || [];
      if (cols.every((c) => row[c.i] == null || row[c.i] === '')) continue;
      rows.push(cols.map((c) => (typeof row[c.i] === 'number' ? row[c.i] : txt(row[c.i]))));
    }
    out.exportDB = { headers: cols.map((c) => c.label), rows };
  }

  // ---------- 7. Dispatch log (this month's date columns) ----------
  const dp = sheets.find((s) => /^dispatched/i.test(s.name));
  if (dp && out.meta.month) {
    out.sheetsUsed.dispatch = dp.name;
    const g = G(dp);
    const h = findHeader(g, 'product code', 10);
    if (h) {
      const idx = [], dates = [];
      (g[h.r] || []).forEach((v, i) => {
        const d = toIso(v);
        if (d && d.slice(0, 7) === out.meta.month) { idx.push(i); dates.push(d); }
      });
      const rows = [];
      for (let r = h.r + 1; r < g.length; r++) {
        const row = g[r] || [];
        const cat = txt(row[h.c]);
        if (!cat || clean(cat) === 'total') continue;
        const qty = idx.map((i) => num(row[i]) || 0);
        if (qty.some((q) => q)) rows.push({ cat, qty });
      }
      out.dispatch = { dates, rows };
    }
  }

  if (mc && !out.families.length) warnings.push('Family summary table was empty.');
  if (!out.summary) warnings.push("Daily summary ('Particular' table) not found - charts will use the trend table.");
  if (!out.trend) warnings.push("Trend table ('Date' header) not found.");
  if (!out.plan) warnings.push("Plan matrix ('Customer Category' header) not found.");
  if (!out.zv) warnings.push("ZV forecast ('DB Family' + 'ZV' header) not found.");
  out.warnings = warnings;
  return out;
}

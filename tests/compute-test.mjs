import { createRequire } from 'module';
import fs from 'fs';
import { parseWorkbook } from '../js/parser.js';
import { ensureShapes } from '../js/compute.js';
const XLSX = createRequire(import.meta.url)('xlsx');
const wb = XLSX.read(fs.readFileSync(new URL('./sample.xlsx', import.meta.url).pathname), { type: 'buffer', cellDates: true });
const orig = parseWorkbook(XLSX, wb, 't');
const d = ensureShapes(JSON.parse(JSON.stringify(orig)));
let bad = 0;
const eq = (name, a, b, tol = 0.051) => { const ok = (a == null && b == null) || Math.abs((a ?? 0) - (b ?? 0)) <= tol; if (!ok) { bad++; console.log('MISMATCH', name, 'excel=', a, 'app=', b); } };
orig.families.forEach((f, i) => {
  const g = d.families.find((x) => x.family === f.family);
  if (!g) { console.log('missing family', f.family); bad++; return; }
  for (const k of ['schedule', 'planned', 'dispatch', 'ready', 'bal', 'yPlan', 'yActual', 'tFab', 'tPC', 'tAsm', 'tmrw']) eq(`${f.family}.${k}`, f[k], g[k]);
  eq(`${f.family}.pct`, f.pct, g.pct, 0.0001); eq(`${f.family}.adh (excel range quirk tolerated)`, f.adh, g.adh, 0.01);
});
for (const k of ['daysCompleted', 'pctDays', 'schedulePct', 'adherence', 'runRate']) eq('meta.' + k, orig.meta[k], d.meta[k], 0.01);
console.log('asking rate excel', orig.meta.askingRate, 'app', d.meta.askingRate);
console.log('catLines', orig.catLines, d.catLines);
const s0 = orig.summary.rows['Daily Achieved'].values.slice(0, 7), s1 = d.summary.rows['Daily Achieved'].values.slice(0, 7);
console.log('daily achieved excel', s0.join(), 'app', s1.join());
console.log(bad ? `${bad} mismatches` : 'ALL MATCH');

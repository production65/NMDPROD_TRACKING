// Regenerates data/seed.json from an Excel file:  npm run seed -- path/to/file.xlsx
import { createRequire } from 'module';
import fs from 'fs';
import { parseWorkbook } from '../js/parser.js';
const XLSX = createRequire(import.meta.url)('xlsx');
const file = process.argv[2] || new URL('./sample.xlsx', import.meta.url).pathname;
const wb = XLSX.read(fs.readFileSync(file), { type: 'buffer', cellDates: true });
const d = parseWorkbook(XLSX, wb, 'bundled sample');
fs.writeFileSync(new URL('../data/seed.json', import.meta.url), JSON.stringify(d));
console.log('wrote data/seed.json', d.cats.length, 'catalogue lines');

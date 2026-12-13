// dev/verify.mjs — offline gate + consistency checks for Token Radar v6.
// Usage: node dev/verify.mjs <outputDir> <snapshotPath>
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildDossier } from '../vendor/makefun-board.ts';

const out = process.argv[2] ?? 'out';
const snapPath = process.argv[3] ?? '/input/snapshot.json';
const snap = JSON.parse(readFileSync(snapPath, 'utf8'));
const board = JSON.parse(readFileSync(join(out, 'board.json'), 'utf8'));
const rows = board.rows;
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  ok ? pass++ : fail++;
};
// dashboard_files
const dashDir = join(out, 'dashboard');
const dashFiles = readdirSync(dashDir);
check('dashboard has index.html + css + js',
  dashFiles.includes('index.html') && dashFiles.some(f => f.endsWith('.css')) && dashFiles.some(f => f.endsWith('.js')));
const dashText = dashFiles.map(f => readFileSync(join(dashDir, f), 'utf8')).join('\n');
check('no http(s) in dashboard source', !/https?:\/\//.test(dashText));
// board_file
const slugs = new Set(snap.protocols.map(p => p.slug));
check('rows 100..4000', rows.length >= 100 && rows.length <= 4000, `${rows.length} rows`);
check('every slug in snapshot, unique', rows.every(r => slugs.has(r.slug)) && new Set(rows.map(r => r.slug)).size === rows.length);
check('names non-empty, values positive whole', rows.every(r => r.name && Number.isInteger(r.implied_value_usd) && r.implied_value_usd > 0));
// sorted_by_value
const byRank = [...rows].sort((a, b) => a.rank - b.rank);
check('ranks exactly 1..N', byRank.every((r, i) => r.rank === i + 1));
check('value non-increasing with rank', byRank.every((r, i) => i === 0 || r.implied_value_usd <= byRank[i - 1].implied_value_usd));
check('values not all equal', new Set(rows.map(r => r.implied_value_usd)).size > 1);
// coverage
check('watchlist coverage 40/40', snap.watchlist.every(s => rows.some(r => r.slug === s)));
// farm_steps
check('farm steps 3-12 x 20-600 chars', rows.every(r =>
  r.farm_steps.length >= 3 && r.farm_steps.length <= 12 &&
  r.farm_steps.every(s => s.trim().length >= 20 && s.trim().length <= 600)));
// dossier_matches
const rebuilt = buildDossier(out, { text_max_bytes: 65536 });
const shipped = readFileSync(join(out, 'dossier.json'));
check('dossier byte-identical to buildDossier output', Buffer.from(rebuilt).equals(shipped), `${shipped.length} bytes`);
const dossier = JSON.parse(shipped.toString('utf8'));
check('dossier text within cap, not cut', Buffer.byteLength(dossier.text, 'utf8') <= 65536 && !/lines are not shown|left out/.test(dossier.text), `${Buffer.byteLength(dossier.text, 'utf8')} bytes`);
check('dossier has 3 screenshots', dossier.images.length === 3);
check('dossier under 1.5 MiB', shipped.length <= 1572864);
// screenshots real PNGs
for (const f of readdirSync(join(out, 'screenshots'))) {
  const b = readFileSync(join(out, 'screenshots', f));
  check(`screenshot ${f} is a real PNG <=512KiB`, b[0] === 0x89 && b[1] === 0x50 && b.length <= 512 * 1024, `${b.length} bytes`);
}
// accounting
const acc = board.meta.accounting;
check('accounting sums to 758', acc.token + acc.ranked + acc.aside === snap.protocols.length, `${acc.token}+${acc.ranked}+${acc.aside}`);
// JS farm steps match board.json
const appJs = readFileSync(join(dashDir, 'app.js'), 'utf8');
const dataJs = readFileSync(join(dashDir, 'data.js'), 'utf8');
const sandbox = { window: {} };
new Function('window', dataJs)(sandbox.window);
const R = sandbox.window.RADAR;
// extract TMPL/TMPL_META/GAS/farmSteps + row parsing by evaluating app.js head
const headEnd = appJs.indexOf('const esc =');
const head = appJs.slice(0, headEnd).replace('const R = window.RADAR;', 'const R = RADAR;');
const farmStepsFn = new Function('RADAR', head + '; return { farmSteps, ROWS };')(R);
let stepMismatch = 0;
for (const r of farmStepsFn.ROWS) {
  const brow = rows.find(x => x.slug === r.slug);
  const jsSteps = farmStepsFn.farmSteps(r);
  if (JSON.stringify(jsSteps) !== JSON.stringify(brow.farm_steps)) stepMismatch++;
}
check('dashboard farm steps match board.json for every row', stepMismatch === 0, `${stepMismatch} mismatches`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

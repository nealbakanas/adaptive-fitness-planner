// Verifies that every runtime module in js/ is precached in sw.js's SHELL array (and no stale entries remain).
import { readdirSync, readFileSync } from 'node:fs';

const NON_RUNTIME = /^(tests|smoke|recovery|native-smoke|fake-.*|native-entry)\.js$/;
const sw = readFileSync('sw.js', 'utf8');
const m = /const\s+SHELL\s*=\s*\[([\s\S]*?)\];/.exec(sw);
if (!m) { console.error('Could not find SHELL array in sw.js'); process.exit(1); }

const inShell = new Set([...m[1].matchAll(/['"](js\/[^'"]+\.js)['"]/g)].map(x => x[1]));
const onDisk = new Set(readdirSync('js').filter(f => f.endsWith('.js') && !NON_RUNTIME.test(f)).map(f => `js/${f}`));

const missing = [...onDisk].filter(f => !inShell.has(f)).sort();
const extra = [...inShell].filter(f => !onDisk.has(f)).sort();

if (missing.length || extra.length) {
  if (missing.length) console.error('Missing from sw.js SHELL:\n  ' + missing.join('\n  '));
  if (extra.length) console.error('Listed in sw.js SHELL but not a runtime js/ file:\n  ' + extra.join('\n  '));
  process.exit(1);
}
console.log(`sw.js SHELL OK (${inShell.size} runtime js modules)`);

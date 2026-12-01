// Runs all four browser test harnesses (tests.html, smoke.html, recovery.html, native.html) in headless Chromium.
// Used by .github/workflows/ci.yml; can also be run locally with `npx playwright install chromium && node scripts/run-tests.mjs`.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';

const ROOT = resolve('.');
const PAGES = ['tests.html', 'smoke.html', 'recovery.html', 'native.html'];
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
};

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0].replace(/^\/+/, '') || 'index.html';
  const filePath = resolve(ROOT, urlPath);
  if (!filePath.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  try {
    const data = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404).end('Not found');
  }
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;
const browser = await chromium.launch();
let failed = false;

try {
  for (const name of PAGES) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await page.goto(`${base}/${name}`, { waitUntil: 'domcontentloaded' });

    // Poll until #summary settles (resilient to recovery.html's multi-phase location.reload()).
    const deadline = Date.now() + 60_000;
    let summary = '';
    let fails = [];
    while (Date.now() < deadline) {
      try {
        const res = await page.evaluate(() => ({
          s: document.getElementById('summary')?.textContent?.trim() ?? '',
          f: [...document.querySelectorAll('.FAIL')].map(el => el.textContent.trim()),
        }));
        if (res.s && !/running/i.test(res.s)) {
          summary = res.s;
          fails = res.f;
          break;
        }
      } catch {
        // Execution context destroyed during reload (recovery.html): wait and retry.
      }
      await new Promise(r => setTimeout(r, 250));
    }

    const timedOut = !summary;
    const bad = timedOut || fails.length > 0 || pageErrors.length > 0 || /[1-9]\d*\s+fail/i.test(summary);
    console.log(`${bad ? 'FAIL' : 'PASS'}  ${name.padEnd(15)} ${timedOut ? 'Timed out waiting for #summary' : summary}`);
    for (const f of fails) console.log(`  - ${f}`);
    for (const e of pageErrors) console.log(`  - pageerror: ${e}`);
    if (bad) failed = true;
    await ctx.close();
  }
} finally {
  await browser.close();
  server.close();
}

process.exit(failed ? 1 : 0);

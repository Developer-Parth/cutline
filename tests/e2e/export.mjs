import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

const PORT = 5199;
const PAGE_URL = `http://127.0.0.1:${PORT}/e2e.html`;
const outDir = new URL('./out/', import.meta.url).pathname;
mkdirSync(outDir, { recursive: true });

const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], {
  cwd: new URL('../../', import.meta.url).pathname,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d.toString(); });
server.stderr.on('data', (d) => { serverLog += d.toString(); });

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const res = await fetch(PAGE_URL);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  throw new Error(`vite did not start\n${serverLog}`);
}

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required', '--enable-features=SharedArrayBuffer'],
});

try {
  await waitForServer();
  const page = await browser.newPage();
  page.on('console', (msg) => console.log('[page]', msg.type(), msg.text()));
  page.on('pageerror', (err) => console.log('[pageerror]', err.message));
  await page.goto(PAGE_URL, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.cutline !== undefined', { timeout: 30000 });
  const setup = await page.evaluate(() => window.cutline.setup());
  console.log('setup', JSON.stringify(setup));
  const previewHash = await page.evaluate(() => window.cutline.hashFrame(45));
  console.log('preview-hash-45', previewHash);
  const exportHash = await page.evaluate(() => window.cutline.hashFrame(45));
  console.log('repeat-hash-45', exportHash);
  const started = Date.now();
  const result = await page.evaluate(() => window.cutline.runExport());
  const wall = Date.now() - started;
  writeFileSync(`${outDir}export.mp4`, Buffer.from(result.base64, 'base64'));
  console.log('stats', JSON.stringify(result.stats));
  console.log('wall-ms', wall);
  console.log('hash-match', previewHash === exportHash);
} finally {
  await browser.close();
  server.kill('SIGTERM');
}

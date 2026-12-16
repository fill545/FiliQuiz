// Verifica headless del guscio FiliQuiz v3 (home, barra, errore).
// I siti veri dei giochi si verificano a parte (URL sorgente): qui la
// rete della VM non li raggiunge in Chromium, quindi il clic su una
// carta viene intercettato e controllato come messaggio all'host.
const { chromium } = require('./node_modules/playwright-core');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SHOTS = path.join(ROOT, 'shots-v3');
fs.mkdirSync(SHOTS, { recursive: true });

const MIME = { '.html': 'text/html', '.jpg': 'image/jpeg', '.png': 'image/png', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  const file = path.join(ROOT, url === '/' ? 'app.html' : url);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome',
    args: ['--no-sandbox'],
  });
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  page.on('requestfailed', r => errors.push('REQFAIL ' + r.url()));

  // Intercetta i messaggi verso l'host Windows.
  await page.addInitScript(() => {
    window.__msgs = [];
    window.chrome = window.chrome || {};
    window.chrome.webview = { postMessage: m => window.__msgs.push(m) };
  });

  await page.goto(base + '/app.html', { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  const cards = await page.locator('.card').count();
  const cats = await page.locator('nav .cat').count();
  console.log('carte:', cards, 'categorie nav:', cats);
  await page.screenshot({ path: path.join(SHOTS, 'home-1280.png') });

  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(SHOTS, 'home-1920.png') });
  await page.setViewportSize({ width: 1280, height: 800 });

  // Ricerca
  await page.fill('#search', 'wordle');
  await page.waitForTimeout(350);
  console.log('carte dopo ricerca "wordle":', await page.locator('.card').count());
  await page.fill('#search', 'zzzz');
  await page.waitForTimeout(300);
  console.log('vuoto visibile:', await page.locator('#empty').isVisible());
  await page.fill('#search', '');
  await page.waitForTimeout(300);

  // Categoria
  await page.locator('nav .cat', { hasText: 'Storia' }).click();
  await page.waitForTimeout(350);
  console.log('carte categoria Storia:', await page.locator('.card').count());
  await page.locator('nav .cat', { hasText: 'Tutti i giochi' }).click();
  await page.waitForTimeout(350);

  // Clic carta -> messaggio open-game con URL vero
  await page.locator('.card', { hasText: 'Daily Feud' }).first().click();
  await page.waitForTimeout(300);
  const msgs = await page.evaluate(() => window.__msgs);
  console.log('messaggi host:', JSON.stringify(msgs));
  console.log('statistiche oggi:', await page.locator('#st-today').innerText());

  // Crediti
  await page.click('#credits-btn');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(SHOTS, 'crediti.png') });
  await page.keyboard.press('Escape');

  // Barra superiore in caricamento
  const bar = await browser.newPage({ viewport: { width: 1280, height: 56 } });
  bar.on('pageerror', e => errors.push('bar: ' + e));
  await bar.goto(base + '/bar.html');
  await bar.evaluate(() => {
    filiquizBar.setGame('Daily Feud', 'Parole', 'ed0.it');
    filiquizBar.setLoading(true, 'Connessione a ed0.it…');
  });
  await bar.waitForTimeout(450);
  await bar.screenshot({ path: path.join(SHOTS, 'barra-caricamento.png') });
  await bar.evaluate(() => { filiquizBar.setLoading(false); filiquizBar.toast('Zoom 110%'); });
  await bar.waitForTimeout(350);
  await bar.screenshot({ path: path.join(SHOTS, 'barra-pronta.png') });

  // Errore offline
  const err = await browser.newPage({ viewport: { width: 1280, height: 744 } });
  err.on('pageerror', e => errors.push('error: ' + e));
  await err.goto(base + '/error.html?game=' + encodeURIComponent('Daily Feud'));
  await err.waitForTimeout(500);
  await err.screenshot({ path: path.join(SHOTS, 'errore-offline.png') });

  console.log('errori console/rete guscio:', errors.length ? errors : 'nessuno');
  await browser.close();
  server.close();
  if (cards !== 23 || errors.length) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });

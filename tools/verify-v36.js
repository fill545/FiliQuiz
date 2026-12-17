// Verifica headless del guscio FiliQuiz v3.6 premium (home essenziale: avatar+nome, niente hero/statistiche).
// I siti veri dei giochi si verificano a parte (URL sorgente): qui il
// clic su una carta viene intercettato come messaggio all'host Windows.
const { chromium } = require('./node_modules/playwright-core');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SHOTS = path.join(ROOT, 'shots-v36');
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

  await page.addInitScript(() => {
    window.__msgs = [];
    window.chrome = window.chrome || {};
    window.chrome.webview = { postMessage: m => window.__msgs.push(m) };
  });

  await page.goto(base + '/app.html', { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const cards = await page.locator('.card').count();
  const cats = await page.locator('#rail .cat').count();
  console.log('carte:', cards, 'categorie rail:', cats);
  const avatars = await page.locator('.card .avatar').count();
  await page.evaluate(async () => { for (let y=0;y<document.body.scrollHeight;y+=600){scrollTo(0,y); await new Promise(r=>setTimeout(r,60));} scrollTo(0,0); });
  await page.waitForTimeout(600);
  const broken = await page.evaluate(() => [...document.querySelectorAll('.card .avatar')].filter(i => !i.complete || i.naturalWidth === 0).length);
  console.log('avatar:', avatars, 'rotti:', broken);
  if (avatars !== 23 || broken) process.exit(2);
  await page.screenshot({ path: path.join(SHOTS, 'home-1280.png') });
  console.log('titolo:', await page.locator('#page-title').innerText());
  console.log('stato:', await page.locator('#head-sub').innerText());
  const rimossi = await page.evaluate(() => ({
    barra: !document.querySelector('.day-progress'),
    conteggio: !document.body.innerText.includes('aperti oggi'),
    spunta: !document.querySelector('.done'),
  }));
  console.log('barra/conteggio/spunta rimossi:', JSON.stringify(rimossi));
  if (!rimossi.barra || !rimossi.conteggio || !rimossi.spunta) process.exit(4);
  const overflow = async label => console.log('overflow-x', label + ':',
    await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth));
  await overflow('1280');
  // Hover su una tile: espansione morbida + avatar che cresce
  await page.locator('.card', { hasText: 'Daily Feud' }).first().hover();
  await page.waitForTimeout(550);
  await page.screenshot({ path: path.join(SHOTS, 'home-hover.png') });
  await page.mouse.move(10, 10);

  // Contatore blocchi dall'host
  await page.evaluate(() => window.filiquizShell.setBlocked(17));
  await page.waitForTimeout(300);
  console.log('badge blocchi:', await page.locator('#shield-count').innerText());

  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(SHOTS, 'home-1920.png') });
  await overflow('1920');
  await page.setViewportSize({ width: 900, height: 760 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(SHOTS, 'home-900.png') });
  await overflow('900');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(400);

  // Protezione
  await page.click('#shield-btn');
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(SHOTS, 'protezione.png') });
  console.log('totale bloccati nel foglio:', await page.locator('#blocked-total').innerText());
  const sheetText = await page.locator('#protection-sheet').innerText();
  console.log('testo spazi richiusi:', sheetText.includes('spazi richiusi'));
  if (!sheetText.includes('spazi richiusi')) process.exit(3);
  await page.keyboard.press('Escape');

  // Ricerca + stato vuoto
  await page.fill('#search', 'wordle');
  await page.waitForTimeout(400);
  console.log('carte dopo ricerca "wordle":', await page.locator('.card').count());
  await page.fill('#search', 'zzzz');
  await page.waitForTimeout(400);
  console.log('vuoto visibile:', await page.locator('#empty').isVisible());
  await page.screenshot({ path: path.join(SHOTS, 'ricerca-vuota.png') });
  await page.click('#empty-reset');
  await page.waitForTimeout(400);
  console.log('carte dopo reset:', await page.locator('.card').count());

  // Categoria
  await page.locator('#rail .cat', { hasText: 'Storia' }).click();
  await page.waitForTimeout(600);
  console.log('carte categoria Storia:', await page.locator('.card').count());
  await page.screenshot({ path: path.join(SHOTS, 'categoria-storia.png') });
  await page.locator('#rail .cat', { hasText: 'Tutti' }).click();
  await page.waitForTimeout(500);

  // Clic carta -> messaggio open-game con URL vero
  await page.locator('.card', { hasText: 'Daily Feud' }).first().click();
  await page.waitForTimeout(650); // espansione apertura (~170ms) + render
  const msgs = await page.evaluate(() => window.__msgs);
  console.log('messaggi host:', JSON.stringify(msgs));
  console.log('sottotitolo dopo apertura (solo data):', await page.locator('#head-sub').innerText());

  // Barra gioco: caricamento + contatore blocchi + toast
  const bar = await browser.newPage({ viewport: { width: 1280, height: 64 } });
  bar.on('pageerror', e => errors.push('bar: ' + e));
  await bar.goto(base + '/bar.html');
  await bar.evaluate(() => {
    filiquizBar.setGame('Daily Feud', 'Parole', 'ed0.it', 'assets/avatars/dailyfeud.png');
    filiquizBar.setLoading(true, 'Connessione a ed0.it…');
    filiquizBar.setBlocked(17);
  });
  await bar.waitForTimeout(500);
  await bar.screenshot({ path: path.join(SHOTS, 'barra-caricamento.png') });
  await bar.evaluate(() => { filiquizBar.setLoading(false); filiquizBar.toast('Zoom 110%'); });
  await bar.waitForTimeout(450);
  await bar.screenshot({ path: path.join(SHOTS, 'barra-pronta.png') });

  // Errore offline
  const err = await browser.newPage({ viewport: { width: 1280, height: 724 } });
  err.on('pageerror', e => errors.push('error: ' + e));
  await err.goto(base + '/error.html?game=' + encodeURIComponent('Daily Feud'));
  await err.waitForTimeout(600);
  await err.screenshot({ path: path.join(SHOTS, 'errore-offline.png') });

  console.log('errori console/rete guscio:', errors.length ? errors : 'nessuno');
  await browser.close();
  server.close();
  if (cards !== 23 || cats !== 8 || errors.length) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });

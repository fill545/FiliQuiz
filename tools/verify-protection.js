#!/usr/bin/env node
/* FiliQuiz v3.1.0 — verifica del modulo blocchi.
 *
 * Uso:  node tools/verify-protection.js
 *
 * Cosa controlla:
 *  1) Liste estratte da windows/Protection.cs (host giochi, essenziali,
 *     domini bloccati con motivo): il matching in JS qui sotto replica
 *     fedelmente quello C# (dominio esatto o vero sottodominio,
 *     allowlist con precedenza assoluta, regola percorso Google Ads,
 *     navigazione solo verso i giochi). Se Protection.cs cambia le
 *     regole, aggiornare anche questo file.
 *  2) Almeno 25 URL pubblicitari/traccianti noti devono risultare bloccati;
 *     tutti i 23 URL dei giochi consentiti (non bloccati + navigazione
 *     consentita); sottodomini dei domini bloccati bloccati; host simili
 *     ma diversi NON bloccati; risorse essenziali non bloccate.
 *  3) Fixture HTML in Chromium headless (playwright-core) con banner di
 *     consenso Accetta/Rifiuta e contenitori pubblicitari, con
 *     protection.js iniettato come farebbe WebView2: il rifiuto deve
 *     essere cliccato, l'accetta mai, banner rimosso/nascosto,
 *     pubblicità nascoste, contenuto gioco visibile,
 *     Notification.requestPermission deve risolvere "denied".
 *  4) Fixture pulizia pubblicità con misure layout prima/dopo: banner
 *     top/side/in-feed, placeholder monocolori, sticky/anchor che
 *     spingono body/html, iframe dimensioni standard, genitori vuoti
 *     annidati, ads iniettate in ritardo/SPA/shadow DOM, interstitial,
 *     anti-adblock, vendor (taboola/outbrain/criteo/GPT/data-ad),
 *     conteggi esatti senza doppi genitori/figli, falsi positivi
 *     (shadow/download/header/leaderboard/banner del gioco) e
 *     canvas/input/button/video mai rimossi.
 *  5) Piattaforme ads gestite (caso Flagle/Raptive v3.3.0): domini
 *     wrapper bloccati a rete (raptive/adthrive/cafemedia, mediavine,
 *     ezoic, freestar, playwire, venatus, nitropay, snigel e simili)
 *     e fixture fedele Flagle con banner sopra la board, colonne
 *     sticky laterali, sticky footer, video flottante e interstitial
 *     con iframe creativi vuoti: nessun riquadro residuo, layout
 *     richiuso, board centrata, input guess funzionante; più casi
 *     Mediavine (.mv-ad-box) / Ezoic (placeholder) / wrapper riservato
 *     generico senza token e falsi positivi vendor con contenuto gioco.
 *  6) Controllo generale 23 giochi (v3.4.0): domini ezodn/btloader/
 *     longitudeads/intergient/aps.amazon + SSP Nerdle (gumgum, kargo,
 *     insticator, richaudience, conversantmedia/epsilon) e fixture
 *     Angle Snigel adngin, Freestar GuessTheHouse menu-ad+sticky+muro
 *     btloader, Nerdle Longitude banner tastiera+modale, Playwire
 *     Rankdle card Sponsored in-grid+bottom rail, Mediavine SizeItUp
 *     sticky sopra Lock In; falsi positivi Ko-fi/promo house.
 *
 * Stampa i conteggi ed esce con codice 1 se qualcosa non va.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PROTECTION_CS = path.join(ROOT, 'windows', 'Protection.cs');
const PROTECTION_JS = path.join(ROOT, 'windows', 'protection.js');

let failures = 0;
let checks = 0;
function check(label, condition, detail) {
  checks++;
  if (condition) {
    console.log('  ok   ' + label);
  } else {
    failures++;
    console.log('  FAIL ' + label + (detail ? ' — ' + detail : ''));
  }
}

/* ------------------------------------------------------------------ */
/* Estrazione liste da Protection.cs                                   */
/* ------------------------------------------------------------------ */
function extractStringArray(source, name) {
  const start = source.indexOf(name);
  if (start === -1) throw new Error('Array non trovato in Protection.cs: ' + name);
  const open = source.indexOf('{', start);
  const close = source.indexOf('};', open);
  const body = source.slice(open, close);
  const values = [];
  const re = /"([^"]+)"/g;
  let m;
  while ((m = re.exec(body)) !== null) values.push(m[1]);
  return values;
}

function extractBlocked(source) {
  const start = source.indexOf('Blocked =');
  if (start === -1) throw new Error('Lista Blocked non trovata in Protection.cs');
  const open = source.indexOf('{', start);
  const close = source.indexOf('};', open);
  const body = source.slice(open, close);
  const entries = [];
  const re = /\("([^"]+)",\s*"([^"]+)"\)/g;
  let m;
  while ((m = re.exec(body)) !== null) entries.push({ domain: m[1], reason: m[2] });
  return entries;
}

const csSource = fs.readFileSync(PROTECTION_CS, 'utf8');
const gameHosts = extractStringArray(csSource, 'GameHosts');
const essentialHosts = extractStringArray(csSource, 'EssentialHosts');
const allowedHosts = gameHosts.concat(essentialHosts);
const blocked = extractBlocked(csSource);

console.log('Liste estratte da Protection.cs:');
console.log('  host giochi:      ' + gameHosts.length);
console.log('  host essenziali:  ' + essentialHosts.length);
console.log('  domini bloccati:  ' + blocked.length);
check('lista bloccati ampia (>= 80 domini)', blocked.length >= 80, String(blocked.length));
check('domini bloccati con piattaforme gestite (>= 140)', blocked.length >= 140,
  String(blocked.length));
check('nessun duplicato in lista bloccati',
  new Set(blocked.map(b => b.domain)).size === blocked.length);
check('nessun host consentito anche in lista bloccati',
  !blocked.some(b => allowedHosts.includes(b.domain)));

/* ------------------------------------------------------------------ */
/* Matching replicato fedelmente da Protection.cs                      */
/* ------------------------------------------------------------------ */
function normalizeHost(host) {
  let h = String(host || '').trim().toLowerCase();
  const slash = h.indexOf('/');
  if (slash >= 0) h = h.slice(0, slash);
  const colon = h.indexOf(':');
  if (colon >= 0) h = h.slice(0, colon);
  if (h.endsWith('.')) h = h.slice(0, -1);
  return h;
}
function hostMatchesDomain(host, domain) {
  return host === domain || host.endsWith('.' + domain);
}
function matchesAny(host, domains) {
  return domains.some(d => hostMatchesDomain(host, d));
}
function isGoogleAdPath(p) {
  p = String(p || '').toLowerCase();
  return p.startsWith('/pagead') || p.startsWith('/aclk') ||
    p.startsWith('/ads/') || p.startsWith('/adservice');
}
function isBlockedUrl(url) {
  let uri;
  try { uri = new URL(url); } catch (e) { return { blocked: false, reason: '' }; }
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(uri.protocol)) {
    return { blocked: false, reason: '' };
  }
  const host = normalizeHost(uri.hostname);
  if (!host) return { blocked: false, reason: '' };
  if (matchesAny(host, allowedHosts)) return { blocked: false, reason: '' };
  if ((host === 'www.google.com' || host === 'google.com') && isGoogleAdPath(uri.pathname)) {
    return { blocked: true, reason: 'pubblicita' };
  }
  for (const entry of blocked) {
    if (hostMatchesDomain(host, entry.domain)) {
      return { blocked: true, reason: entry.reason };
    }
  }
  return { blocked: false, reason: '' };
}
function isAllowedNavigation(url) {
  if (String(url).trim().toLowerCase() === 'about:blank') return true;
  let uri;
  try { uri = new URL(url); } catch (e) { return false; }
  if (!['http:', 'https:'].includes(uri.protocol)) return false;
  const host = normalizeHost(uri.hostname);
  if (host === 'filiquiz.local') return true;
  return matchesAny(host, gameHosts);
}

/* ------------------------------------------------------------------ */
/* Casi URL                                                            */
/* ------------------------------------------------------------------ */
const BLOCKED_URLS = [
  'https://googleads.g.doubleclick.net/pagead/id',
  'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js',
  'https://www.googleadservices.com/pagead/conversion.js',
  'https://www.googletagmanager.com/gtm.js?id=GTM-XXXX',
  'https://www.google-analytics.com/analytics.js',
  'https://analytics.google.com/g/collect',
  'https://fundingchoicesmessages.google.com/i/pub-123',
  'https://www.google.com/pagead/aclk?sa=L',
  'https://aax.amazon-adsystem.com/x/px',
  'https://static.criteo.net/js/ld/publishertag.js',
  'https://cdn.taboola.com/libtrc/loader.js',
  'https://widgets.outbrain.com/outbrain.js',
  'https://ib.adnxs.com/ttj?id=123',
  'https://connect.facebook.net/en_US/fbevents.js',
  'https://www.facebook.com/tr?id=123&ev=PageView',
  'https://analytics.tiktok.com/i18n/pixel/events.js',
  'https://tr.snapchat.com/p',
  'https://static.ads-twitter.com/uwt.js',
  'https://bat.bing.com/bat.js',
  'https://static.hotjar.com/c/hotjar-123.js',
  'https://cdn.mxpnl.com/libs/mixpanel.min.js',
  'https://cdn.amplitude.com/libs/analytics-browser-min.js',
  'https://cdn.segment.com/analytics.js/v1/KEY/analytics.min.js',
  'https://www.clarity.ms/tag/abc123',
  'https://sb.scorecardresearch.com/beacon.js',
  'https://cdn.cookielaw.org/scripttemplates/otSDKStub.js',
  'https://consent.cookiebot.com/uc.js',
  'https://sdk.privacy-center.org/sdk.js',
  'https://cdn.iubenda.com/cs/iubenda_cs.js',
  'https://app.usercentrics.eu/browser-ui/latest/loader.js',
  'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js',
  'https://o123.ingest.sentry.io/api/456/envelope/',
  'https://js-agent.newrelic.com/nr-123.min.js',
  'https://securepubads.g.doubleclick.net/tag/js/gpt.js',
  'https://adservice.google.com/adsid/integrator.js',
  // Piattaforme ads gestite: wrapper/header-bidding bloccati alla
  // sorgente, così gli slot riservati non nascono (caso Flagle).
  'https://ads.raptive.com/sites/abc/ads.min.js',
  'https://ads.adthrive.com/sites/abc/ads.min.js',
  'https://www.cafemedia.com/ads.js',
  'https://scripts.mediavine.com/tags/flagle.js',
  'https://faves.grow.me/main.js',
  'https://www.ezoic.com/ezoic/sa.min.js',
  'https://www.ezoic.net/ezoic/sa.min.js',
  'https://www.ezojs.com/ezoic/sa.min.js',
  'https://cmp.gatekeeperconsent.com/min.js',
  'https://www.freestar.com/ads.js',
  'https://a.pub.network/flagle/pubfig.min.js',
  'https://cdn.playwire.com/bolt/js/zeus/embed.js',
  'https://hb.venatus.com/ads.js',
  'https://s.nitropay.com/ads-123.js',
  'https://www.snigel.com/ads.js',
  'https://cdn.snigelweb.com/ads.js',
  'https://www.monumetric.com/ads.js',
  'https://www.publift.com/ads.js',
  'https://www.shemedia.com/ads.js',
  'https://www.adpushup.com/ads.js',
  'https://www.setupad.com/ads.js',
  'https://www.monetizemore.com/ads.js',
  'https://www.aditude.com/ads.js',
  'https://live.primis.tech/live/liveView.php',
  'https://server.cpmstar.com/view.aspx',
  // v3.4.0 — controllo generale 23 giochi.
  'https://g.ezodn.com/ezoic/sa.min.js',
  'https://btloader.com/tag?o=123&upapi=true',
  'https://www.blockthrough.com/ads.js',
  'https://client.longitudeads.com/nerdle/ads.js',
  'https://cdn.intergient.com/stack/123/zeus.js',
  'https://aps.amazon.com/aax2/apstag.js',
  'https://c.gumgum.com/ads/com/gumgum-ads.js',
  'https://crb.kargo.com/api/v1/dsync',
  'https://www.insticator.com/ads.js',
  'https://www.richaudience.com/ads.js',
  'https://www.conversantmedia.com/ads.js',
  'https://www.epsilon.com/ads.js',
];

const GAME_URLS = [
  'https://angle.wtf/',
  'https://www.ed0.it/quiz/crononews',
  'https://www.ed0.it/quiz/dailyfeud/',
  'https://www.ed0.it/quiz/it/lafrasefortunata',
  'https://www.ed0.it/quiz/jetlagged/',
  'https://www.ed0.it/quiz/parolachiave/',
  'https://www.ed0.it/quiz/totoquiz',
  'https://dialed.gg/color',
  'https://dialed.gg/color2',
  'https://dialed.gg/sound',
  'https://dialed.gg/time',
  'https://flagle-game.com/',
  'https://www.foodguessr.com/',
  'https://guessthe.house/',
  'https://highguessr-449b5.web.app/',
  'https://nerdlegame.com/',
  'https://quordlegame.org/it/',
  'https://rankdle.com/',
  'https://magnitudle.com/size-it-up',
  'https://spotle.io/',
  'https://www.timdle.com/',
  'https://timeguessr.com/it/play?mode=daily',
  'https://pietroppeter.github.io/wordle-it/',
];

const ESSENTIAL_URLS = [
  'https://fonts.googleapis.com/css2?family=Inter',
  'https://fonts.gstatic.com/s/inter/v13/font.woff2',
  'https://cdnjs.cloudflare.com/ajax/libs/jquery/3.7.1/jquery.min.js',
  'https://cdn.jsdelivr.net/npm/vue@3/dist/vue.global.js',
  'https://unpkg.com/react@18/umd/react.production.min.js',
  'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Foto.jpg',
  'https://i.scdn.co/image/ab67616d0000b273',
  'https://a.tile.openstreetmap.org/12/2125/1443.png',
  'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer',
  'https://maps.googleapis.com/maps/api/js?key=XXX',
  'https://filiquiz-123.firebaseio.com/daily.json',
  'https://firestore.googleapis.com/v1/projects/x/databases/(default)/documents',
];

const SIMILAR_NOT_BLOCKED = [
  'https://notdoubleclick.example/script.js',
  'https://doubleclick.net.evil.example/script.js',
  'https://fake-google-analytics.example/collect',
  'https://angle.wtf/ads/level-1', // host gioco: mai bloccato, anche con /ads/
  'https://www.ed0.it/quiz/totoquiz?ads=1',
  'https://notraptive.example/script.js',
  'https://raptive.com.evil.example/script.js',
  'https://flagle-game.com/raptive-ad', // allowlist gioco prioritaria
  'https://flagle-game.com/ads/banner.png',
  'https://www.amazon.com/dp/B012345678', // aps.amazon.com != amazon.com
  'https://rich-audience.com/script.js', // nome reale: richaudience.com
  'https://notbtloader.example/script.js',
  'https://btloader.com.evil.example/script.js',
];

console.log('\nURL pubblicitari/traccianti da bloccare (' + BLOCKED_URLS.length + '):');
for (const url of BLOCKED_URLS) {
  const r = isBlockedUrl(url);
  check('bloccato ' + url, r.blocked, 'reason=' + r.reason);
}

console.log('\nURL dei 23 giochi consentiti:');
check('sono esattamente 23 URL gioco', GAME_URLS.length === 23, String(GAME_URLS.length));
for (const url of GAME_URLS) {
  check('gioco consentito ' + url,
    !isBlockedUrl(url).blocked && isAllowedNavigation(url));
}

console.log('\nRisorse essenziali non bloccate:');
for (const url of ESSENTIAL_URLS) {
  check('essenziale ' + url, !isBlockedUrl(url).blocked);
}

console.log('\nHost simili ma diversi, NON bloccati:');
for (const url of SIMILAR_NOT_BLOCKED) {
  check('non bloccato ' + url, !isBlockedUrl(url).blocked);
}

console.log('\nSottodomini e navigazione:');
check('sottodominio profondo bloccato',
  isBlockedUrl('https://a.b.c.doubleclick.net/x').blocked);
check('sottodominio consenso bloccato',
  isBlockedUrl('https://geolocation.onetrust.com/cookieconsentpub/v1/geo/location').blocked);
check('sottodominio profondo piattaforma gestita bloccato',
  isBlockedUrl('https://a.b.ads.adthrive.com/x.js').blocked);
check('navigazione verso pubblicità negata',
  !isAllowedNavigation('https://googleads.g.doubleclick.net/landing'));
check('navigazione verso piattaforma gestita negata',
  !isAllowedNavigation('https://ads.raptive.com/landing'));
check('navigazione verso sito esterno negata',
  !isAllowedNavigation('https://example.com/'));
check('navigazione verso altro github.io negata',
  !isAllowedNavigation('https://qualcunaltro.github.io/gioco/'));
check('risorsa essenziale non è navigazione',
  !isAllowedNavigation('https://fonts.googleapis.com/css2'));
check('about:blank consentito', isAllowedNavigation('about:blank'));
check('data: URL non bloccato', !isBlockedUrl('data:image/png;base64,iVBOR').blocked);

/* ------------------------------------------------------------------ */
/* Fixture in Chromium headless                                        */
/* ------------------------------------------------------------------ */
function findChromium() {
  const base = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (!fs.existsSync(base)) return null;
  const dirs = fs.readdirSync(base).sort().reverse();
  const candidates = [];
  for (const dir of dirs) {
    candidates.push(path.join(base, dir, 'chrome-linux64', 'chrome'));
    candidates.push(path.join(base, dir, 'chrome-linux', 'chrome'));
    candidates.push(path.join(base, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'));
  }
  return candidates.find(p => fs.existsSync(p)) || null;
}

const FIXTURE_HTML = `<!doctype html>
<html lang="it"><head><meta charset="utf-8"><title>Gioco finto</title></head>
<body>
  <main id="game">
    <h1>Il gioco</h1>
    <button id="play">Gioca</button>
    <div class="scoreboard">Serie daily: 7</div>
  </main>

  <ins class="adsbygoogle" style="display:block;width:300px;height:250px">ADS</ins>
  <div class="ad-container" style="width:728px;height:90px">Banner pubblicitario</div>
  <iframe src="https://googleads.g.doubleclick.net/pagead/ads" width="300" height="250"></iframe>
  <div aria-label="Advertisement" style="width:300px;height:100px">Ad</div>

  <div id="onetrust-banner-sdk" role="dialog"
       style="position:fixed;bottom:0;left:0;right:0;background:#fff;padding:16px">
    <p>Usiamo i cookie per migliorare la tua esperienza e per la pubblicità.</p>
    <button id="accept-btn">Accetta tutto</button>
    <button id="onetrust-reject-all-handler">Rifiuta tutto</button>
    <button id="manage-btn">Personalizza</button>
  </div>

  <div id="generic-cookie-banner" class="cookie-consent"
       style="position:fixed;top:0;left:0;right:0;background:#eee;padding:12px">
    <p>Questo sito usa cookie di profilazione.</p>
    <button id="generic-accept">Accetta</button>
    <button id="generic-reject">Solo necessari</button>
  </div>

  <script>
    window.__flags = { accept: 0, reject: 0, genericAccept: 0, genericReject: 0 };
    document.getElementById('accept-btn').addEventListener('click', function () {
      window.__flags.accept++;
      document.getElementById('onetrust-banner-sdk').remove();
    });
    document.getElementById('onetrust-reject-all-handler').addEventListener('click', function () {
      window.__flags.reject++;
      document.getElementById('onetrust-banner-sdk').remove();
    });
    document.getElementById('generic-accept').addEventListener('click', function () {
      window.__flags.genericAccept++;
      document.getElementById('generic-cookie-banner').remove();
    });
    document.getElementById('generic-reject').addEventListener('click', function () {
      window.__flags.genericReject++;
      document.getElementById('generic-cookie-banner').remove();
    });
    document.body.style.overflow = 'hidden';
  </script>
</body></html>`;

async function runBrowserFixture() {
  console.log('\nFixture Chromium headless (protection.js iniettato):');
  let chromium;
  try {
    chromium = require(path.join(__dirname, 'node_modules', 'playwright-core')).chromium;
  } catch (e) {
    check('playwright-core disponibile in tools/node_modules', false, e.message);
    return;
  }
  const executablePath = findChromium();
  check('Chromium trovato in ~/.cache/ms-playwright', !!executablePath,
    executablePath || 'non trovato');
  if (!executablePath) return;

  const protectionSource = fs.readFileSync(PROTECTION_JS, 'utf8');
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage();

    // Ponte finto verso il guscio, come window.chrome.webview in WebView2.
    await page.addInitScript(() => {
      window.__protectionMessages = [];
      window.visEl = function (el) { return !!el && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden' && el.getBoundingClientRect().height > 0; };
      window.visCount = function (sel) { return [...document.querySelectorAll(sel)].filter(function (el) { return window.visEl(el); }).length; };
      window.chrome = window.chrome || {};
      window.chrome.webview = {
        postMessage: function (msg) { window.__protectionMessages.push(msg); }
      };
    });
    // Lo script di protezione, come AddScriptToExecuteOnDocumentCreatedAsync.
    await page.addInitScript(protectionSource);
    // Idempotenza: una seconda iniezione non deve rompere nulla.
    await page.addInitScript(protectionSource);

    await page.route('https://angle.wtf/**', route => {
      route.fulfill({ status: 200, contentType: 'text/html', body: FIXTURE_HTML });
    });
    await page.goto('https://angle.wtf/', { waitUntil: 'load' });
    await page.waitForTimeout(2500);

    const result = await page.evaluate(async () => {
      function visible(sel) {
        const el = document.querySelector(sel);
        if (!el) return false;
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return s.display !== 'none' && s.visibility !== 'hidden' &&
          r.width > 0 && r.height > 0;
      }
      let permissionResult = 'n/a';
      try { permissionResult = await Notification.requestPermission(); }
      catch (e) { permissionResult = 'error:' + e.message; }
      let queryState = 'n/a';
      try {
        const q = await navigator.permissions.query({ name: 'notifications' });
        queryState = q.state;
      } catch (e) { queryState = 'error:' + e.message; }
      return {
        flags: window.__flags,
        onetrustVisible: visible('#onetrust-banner-sdk'),
        genericVisible: visible('#generic-cookie-banner'),
        adsbygoogleVisible: visible('ins.adsbygoogle'),
        adContainerVisible: visible('.ad-container'),
        adIframeVisible: visible('iframe[src*="doubleclick"]'),
        ariaAdVisible: visible('[aria-label="Advertisement"]'),
        gameVisible: visible('#game'),
        playVisible: visible('#play'),
        notificationPermission: Notification.permission,
        permissionResult,
        queryState,
        messages: window.__protectionMessages || []
      };
    });

    console.log('  fixture: ' + JSON.stringify(result));
    check('rifiuto OneTrust cliccato', result.flags.reject >= 1,
      'reject=' + result.flags.reject);
    check('Accetta OneTrust MAI cliccato', result.flags.accept === 0,
      'accept=' + result.flags.accept);
    check('rifiuto generico (Solo necessari) cliccato', result.flags.genericReject >= 1,
      'genericReject=' + result.flags.genericReject);
    check('Accetta generico MAI cliccato', result.flags.genericAccept === 0,
      'genericAccept=' + result.flags.genericAccept);
    check('banner OneTrust rimosso/nascosto', !result.onetrustVisible);
    check('banner generico rimosso/nascosto', !result.genericVisible);
    check('ins.adsbygoogle nascosto', !result.adsbygoogleVisible);
    check('contenitore ad-container nascosto', !result.adContainerVisible);
    check('iframe doubleclick nascosto', !result.adIframeVisible);
    check('aria-label Advertisement nascosto', !result.ariaAdVisible);
    check('contenuto gioco ancora visibile', result.gameVisible && result.playVisible);
    check('Notification.permission === denied',
      result.notificationPermission === 'denied', result.notificationPermission);
    check('Notification.requestPermission risolve denied',
      result.permissionResult === 'denied', result.permissionResult);
    check('permissions.query notifications === denied',
      result.queryState === 'denied', result.queryState);
    const consentMsgs = result.messages.filter(m => m && m.type === 'protection' && m.kind === 'consent');
    const adsMsgs = result.messages.filter(m => m && m.type === 'protection' && m.kind === 'ads');
    check('postMessage consent ricevuto', consentMsgs.length >= 1,
      JSON.stringify(result.messages));
    check('postMessage ads ricevuto', adsMsgs.length >= 1,
      JSON.stringify(result.messages));
  } finally {
    await browser.close();
  }
}

/* ------------------------------------------------------------------ */
/* Fixture pulizia pubblicità: layout prima/dopo, nessun residuo       */
/* ------------------------------------------------------------------ */
function adPageHtml(body, opts) {
  opts = opts || {};
  return '<!doctype html><html lang="it"' + (opts.htmlAttrs || '') +
    '><head><meta charset="utf-8"><title>Gioco finto</title>' +
    '<style>*{margin:0;padding:0;box-sizing:border-box}' +
    'body{font-family:sans-serif}button{padding:8px 16px}</style>' +
    (opts.head || '') + '</head><body' + (opts.bodyAttrs || '') + '>' +
    body + '</body></html>';
}

const GAME_MAIN =
  '<main id="game" style="height:200px">' +
  '<h1>Il gioco</h1><button id="play">Gioca</button>' +
  '<script>window.__play=0;document.getElementById("play")' +
  '.addEventListener("click",function(){window.__play++;});</script></main>';

async function runAdFixtures() {
  console.log('\nFixture pulizia pubblicità (layout prima/dopo):');
  let chromium;
  try {
    chromium = require(path.join(__dirname, 'node_modules', 'playwright-core')).chromium;
  } catch (e) {
    check('playwright-core disponibile per fixture ads', false, e.message);
    return;
  }
  const executablePath = findChromium();
  if (!executablePath) {
    check('Chromium trovato per fixture ads', false, 'non trovato');
    return;
  }
  const protectionSource = fs.readFileSync(PROTECTION_JS, 'utf8');
  const browser = await chromium.launch({ executablePath, headless: true });

  // inject: 'init' come WebView2, 'manual' dopo le misure "prima".
  async function makePage(html, inject) {
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    await page.addInitScript(() => {
      window.__protectionMessages = [];
      window.visEl = function (el) { return !!el && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden' && el.getBoundingClientRect().height > 0; };
      window.visCount = function (sel) { return [...document.querySelectorAll(sel)].filter(function (el) { return window.visEl(el); }).length; };
      window.chrome = window.chrome || {};
      window.chrome.webview = {
        postMessage: function (msg) { window.__protectionMessages.push(msg); }
      };
    });
    if (inject === 'init') await page.addInitScript(protectionSource);
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith('https://angle.wtf/')) {
        route.fulfill({ status: 200, contentType: 'text/html', body: html });
      } else {
        route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body></body></html>' });
      }
    });
    await page.goto('https://angle.wtf/', { waitUntil: 'load' });
    return page;
  }

  async function adsTotal(page) {
    return page.evaluate(() =>
      (window.__protectionMessages || [])
        .filter(m => m && m.type === 'protection' && m.kind === 'ads')
        .reduce((sum, m) => sum + m.count, 0));
  }

  try {
    /* 1) Banner top 728x90, wrapper min-height/margini: prima/dopo. */
    {
      const page = await makePage(adPageHtml(
        '<div id="top-wrap" style="min-height:110px;margin-bottom:20px;' +
        'padding:10px;background:#ddd">' +
        '<div class="ad-banner" style="width:728px;height:90px;background:#c00">' +
        'Offerta dello sponsor</div></div>' + GAME_MAIN), 'manual');
      const before = await page.evaluate(() => ({
        gameTop: document.getElementById('game').offsetTop,
        wrapHeight: document.getElementById('top-wrap').offsetHeight
      }));
      check('top banner: prima il gioco è spinto giù (130px)',
        before.gameTop === 130, JSON.stringify(before));
      await page.addScriptTag({ content: protectionSource });
      await page.waitForTimeout(2800);
      const after = await page.evaluate(() => ({
        wrap: visEl(document.getElementById('top-wrap')),
        banner: visEl(document.querySelector('.ad-banner')),
        gameTop: document.getElementById('game').offsetTop,
        gameVisible: visEl(document.getElementById('play')).offsetParent ||
          document.getElementById('play').getBoundingClientRect().height > 0
      }));
      check('top banner: wrapper rimosso dal DOM', !after.wrap);
      check('top banner: banner rimosso dal DOM', !after.banner);
      check('top banner: layout richiuso, gioco a 0 (delta 130)',
        after.gameTop === 0 && before.gameTop - after.gameTop === 130,
        JSON.stringify(after));
      check('top banner: gioco visibile', after.gameVisible);
      await page.click('#play');
      check('top banner: pulsante gioco cliccabile',
        await page.evaluate(() => window.__play) === 1);
      check('top banner: conteggio ads esatto = 1', await adsTotal(page) === 1,
        String(await adsTotal(page)));
      await page.close();
    }

    /* 2) Side 300x600 in flex: la colonna sparisce, il gioco si allarga. */
    {
      const page = await makePage(adPageHtml(
        '<div id="layout" style="display:flex">' +
        '<main id="game" style="flex:1;height:300px"><h1>Gioco</h1>' +
        '<button id="play">Gioca</button></main>' +
        '<aside id="side" style="width:320px;padding:10px;background:#eee">' +
        '<div class="ad-slot" style="width:300px;height:600px;background:#c00">' +
        'Sponsor</div></aside></div>'), 'init');
      await page.waitForTimeout(2800);
      const r = await page.evaluate(() => ({
        side: visEl(document.getElementById('side')),
        slot: visEl(document.querySelector('.ad-slot')),
        gameWidth: document.getElementById('game').getBoundingClientRect().width
      }));
      check('side 300x600: colonna ads rimossa', !r.side && !r.slot);
      check('side 300x600: gioco allargato a 1000px', r.gameWidth === 1000,
        String(r.gameWidth));
      check('side 300x600: conteggio ads esatto = 1', await adsTotal(page) === 1);
      await page.close();
    }

    /* 3) In-feed: placeholder monocolori (ad-placeholder e generico). */
    {
      const page = await makePage(adPageHtml(
        '<article id="feed">' +
        '<p id="p1" style="height:40px">Primo paragrafo del gioco.</p>' +
        '<div class="ad-placeholder" style="min-height:250px;' +
        'margin:16px 0;background:#e5e5e5"></div>' +
        '<p id="p2" style="height:40px">Secondo paragrafo.</p>' +
        '<div class="placeholder" style="height:90px;background:#ddd"></div>' +
        '<p id="p3" style="height:40px">Terzo paragrafo.</p></article>'),
        'manual');
      const before = await page.evaluate(() => ({
        p2: document.getElementById('p2').offsetTop,
        p3: document.getElementById('p3').offsetTop
      }));
      check('in-feed: prima p2 a 322 e p3 a 452',
        before.p2 === 322 && before.p3 === 452, JSON.stringify(before));
      await page.addScriptTag({ content: protectionSource });
      await page.waitForTimeout(2800);
      const after = await page.evaluate(() => ({
        adPlaceholder: visEl(document.querySelector('.ad-placeholder')),
        placeholder: visEl(document.querySelector('.placeholder')),
        p2: document.getElementById('p2').offsetTop,
        p3: document.getElementById('p3').offsetTop,
        article: visEl(document.getElementById('feed'))
      }));
      check('in-feed: placeholder rimossi, nessun riquadro residuo',
        !after.adPlaceholder && !after.placeholder);
      check('in-feed: layout richiuso p2 a 40 e p3 a 80',
        after.p2 === 40 && after.p3 === 80, JSON.stringify(after));
      check('in-feed: articolo intatto', after.article);
      check('in-feed: conteggio ads esatto = 2', await adsTotal(page) === 2,
        String(await adsTotal(page)));
      await page.close();
    }

    /* 4) Sticky bottom che spinge body (padding + classe di stato). */
    {
      const page = await makePage(adPageHtml(
        '<main id="game" style="height:600px"><h1>Gioco</h1>' +
        '<button id="play">Gioca</button></main>' +
        '<div class="sticky-ad" style="position:fixed;bottom:0;left:0;' +
        'right:0;height:90px;background:#c00">Sponsor fisso</div>',
        { bodyAttrs: ' style="padding-bottom:100px" class="has-sticky-ad"' }),
        'init');
      await page.waitForTimeout(2800);
      const r = await page.evaluate(() => ({
        sticky: visEl(document.querySelector('.sticky-ad')),
        bodyPaddingBottom: getComputedStyle(document.body).paddingBottom,
        bodyClass: document.body.className
      }));
      check('sticky bottom: banner rimosso', !r.sticky);
      check('sticky bottom: padding-bottom body ripristinato a 0',
        r.bodyPaddingBottom === '0px', r.bodyPaddingBottom);
      check('sticky bottom: classe has-sticky-ad rimossa',
        r.bodyClass.indexOf('has-sticky-ad') === -1, r.bodyClass);
      check('sticky bottom: conteggio ads esatto = 1', await adsTotal(page) === 1);
      await page.close();
    }

    /* 4b) Anchor top che spinge html (margin-top). */
    {
      const page = await makePage(adPageHtml(
        '<div class="anchor-ad" style="position:fixed;top:0;left:0;' +
        'right:0;height:90px;background:#c00">Anchor sponsor</div>' +
        GAME_MAIN,
        { htmlAttrs: ' style="margin-top:90px"' }), 'init');
      await page.waitForTimeout(2800);
      const r = await page.evaluate(() => ({
        anchor: visEl(document.querySelector('.anchor-ad')),
        htmlMarginTop: getComputedStyle(document.documentElement).marginTop,
        gameTop: document.getElementById('game').getBoundingClientRect().top
      }));
      check('anchor top: banner rimosso', !r.anchor);
      check('anchor top: margin-top html ripristinato a 0',
        r.htmlMarginTop === '0px', r.htmlMarginTop);
      check('anchor top: gioco in cima (top 0)', r.gameTop === 0,
        String(r.gameTop));
      check('anchor top: conteggio ads esatto = 1', await adsTotal(page) === 1);
      await page.close();
    }
    /* 5) Iframe dimensioni standard con segnali coerenti + protetti. */
    {
      const page = await makePage(adPageHtml(
        GAME_MAIN +
        '<div id="w1"><iframe id="f-banner" class="banner-frame" ' +
        'width="728" height="90" src="about:blank"></iframe></div>' +
        '<iframe id="f-ads-host" width="300" height="250" scrolling="no" ' +
        'src="https://ads.example.net/banner.html"></iframe>' +
        '<iframe id="f-title" width="320" height="50" title="Advertisement" ' +
        'src="about:blank"></iframe>' +
        '<iframe id="f-leaderboard" class="leaderboard" width="728" ' +
        'height="90" src="about:blank"></iframe>' +
        '<iframe id="f-game" width="300" height="250" ' +
        'title="Video della domanda" src="https://example.com/embed"></iframe>' +
        '<iframe id="f-widget" width="300" height="250" title="Widget meteo" ' +
        'src="https://example.com/widget"></iframe>'), 'init');
      await page.waitForTimeout(2800);
      const r = await page.evaluate(() => {
        const has = id => visEl(document.getElementById(id));
        return {
          banner: has('f-banner'), w1: has('w1'), adsHost: has('f-ads-host'),
          title: has('f-title'), leaderboard: has('f-leaderboard'),
          game: has('f-game'), widget: has('f-widget')
        };
      });
      check('iframe: 728x90 banner-frame rimosso col wrapper',
        !r.banner && !r.w1, JSON.stringify(r));
      check('iframe: 300x250 host ads.* rimosso', !r.adsHost);
      check('iframe: 320x50 title Advertisement rimosso', !r.title);
      check('iframe: 728x90 leaderboard vuoto rimosso', !r.leaderboard);
      check('iframe: video domanda 300x250 intatto', r.game);
      check('iframe: widget con titolo 300x250 intatto', r.widget);
      check('iframe: conteggio ads esatto = 4', await adsTotal(page) === 4,
        String(await adsTotal(page)));
      await page.close();
    }

    /* 6) Genitori vuoti annidati con min-height/margini: prima/dopo. */
    {
      const page = await makePage(adPageHtml(
        '<div id="n1" style="min-height:300px;margin-bottom:24px;' +
        'padding:20px;background:#eee">' +
        '<div id="n2" style="min-height:280px;padding:10px;background:#ddd">' +
        '<div class="ad-slot" style="min-height:250px">' +
        '<ins class="adsbygoogle" style="display:block;width:300px;' +
        'height:250px"></ins></div></div></div>' + GAME_MAIN), 'manual');
      const before = await page.evaluate(() =>
        document.getElementById('game').offsetTop);
      check('annidati: prima il gioco è a 344px', before === 344,
        String(before));
      await page.addScriptTag({ content: protectionSource });
      await page.waitForTimeout(2800);
      const after = await page.evaluate(() => ({
        n1: visEl(document.getElementById('n1')),
        n2: visEl(document.getElementById('n2')),
        slot: visEl(document.querySelector('.ad-slot')),
        ins: visEl(document.querySelector('ins.adsbygoogle')),
        gameTop: document.getElementById('game').offsetTop
      }));
      check('annidati: tutti gli antenati vuoti rimossi',
        !after.n1 && !after.n2 && !after.slot && !after.ins,
        JSON.stringify(after));
      check('annidati: layout richiuso, gioco a 0', after.gameTop === 0);
      check('annidati: conteggio esatto = 1 (niente doppi genitori/figli)',
        await adsTotal(page) === 1, String(await adsTotal(page)));
      await page.close();
    }

    /* 7) Ads iniettate in ritardo, dopo SPA pushState e hashchange. */
    {
      const page = await makePage(adPageHtml(
        '<div id="marker" style="height:40px">Inizio</div>' + GAME_MAIN),
        'init');
      await page.waitForTimeout(1000);
      await page.evaluate(() => {
        setTimeout(() => {
          const wrap = document.createElement('div');
          wrap.id = 'late-wrap';
          wrap.style.cssText = 'min-height:120px;background:#ddd';
          wrap.innerHTML = '<div class="ad-banner" style="height:90px;' +
            'background:#c00">Sponsor tardivo</div>';
          document.body.insertBefore(wrap, document.getElementById('game'));
        }, 500);
      });
      await page.waitForTimeout(3000);
      let r = await page.evaluate(() => ({
        late: visEl(document.getElementById('late-wrap')),
        gameTop: document.getElementById('game').offsetTop
      }));
      check('ritardo: ad iniettata dopo 500ms rimossa col wrapper', !r.late);
      check('ritardo: layout richiuso (gioco a 40)', r.gameTop === 40,
        String(r.gameTop));

      await page.evaluate(() => {
        history.pushState({}, '', '/livello-2');
        setTimeout(() => {
          const widget = document.createElement('div');
          widget.className = 'taboola';
          widget.innerHTML = '<a href="https://example.com/a">Titolo sponsor</a>';
          document.body.appendChild(widget);
        }, 300);
      });
      await page.waitForTimeout(3000);
      r = await page.evaluate(() => ({
        taboola: visEl(document.querySelector('.taboola')),
        path: location.pathname
      }));
      check('SPA: pushState avvenuto e widget taboola rimosso',
        r.path === '/livello-2' && !r.taboola, JSON.stringify(r));

      await page.evaluate(() => {
        location.hash = '#livello-3';
        setTimeout(() => {
          const sticky = document.createElement('div');
          sticky.className = 'sticky-ad';
          sticky.style.cssText = 'position:fixed;bottom:0;left:0;right:0;' +
            'height:60px;background:#c00';
          sticky.textContent = 'Sponsor';
          document.body.appendChild(sticky);
        }, 300);
      });
      await page.waitForTimeout(3000);
      check('hashchange: sticky iniettata rimossa',
        await page.evaluate(() => !visEl(document.querySelector('.sticky-ad'))));
      check('ritardo/SPA/hash: conteggio ads esatto = 3',
        await adsTotal(page) === 3, String(await adsTotal(page)));
      await page.close();
    }

    /* 8) Interstitial overlay con iframe ads e blocco scroll. */
    {
      const page = await makePage(adPageHtml(
        GAME_MAIN +
        '<div id="overlay" class="ad-interstitial" style="position:fixed;' +
        'inset:0;z-index:9999;background:rgba(0,0,0,.8)">' +
        '<button id="close-ad">Chiudi</button>' +
        '<iframe width="320" height="480" ' +
        'src="https://googleads.g.doubleclick.net/pagead/ads"></iframe></div>',
        { bodyAttrs: ' style="overflow:hidden"' }), 'init');
      await page.waitForTimeout(2800);
      const r = await page.evaluate(() => ({
        overlay: visEl(document.getElementById('overlay')),
        iframe: visEl(document.querySelector('iframe')),
        overflow: document.body.style.overflow
      }));
      check('interstitial: overlay rimosso senza cliccare contenuti',
        !r.overlay && !r.iframe);
      check('interstitial: scroll body ripristinato', r.overflow === '',
        r.overflow);
      await page.click('#play');
      check('interstitial: gioco cliccabile dopo la rimozione',
        await page.evaluate(() => window.__play) === 1);
      check('interstitial: conteggio ads esatto = 1',
        await adsTotal(page) === 1, String(await adsTotal(page)));
      await page.close();
    }

    /* 9) Anti-adblock: solo il banner, articolo e paywall intatti. */
    {
      const page = await makePage(adPageHtml(
        '<article id="article" style="height:300px">' +
        '<p>Articolo completo del gioco, testo lungo e vero che deve ' +
        'restare dov\'è, parola per parola.</p></article>' +
        '<div id="paywall" style="height:80px">Abbonati per leggere ' +
        'il resto.</div>' +
        '<div class="adblock-notice" style="position:fixed;bottom:0;' +
        'left:0;right:0;height:80px;background:#333;color:#fff">' +
        '<p>Disattiva adblock per continuare a leggere.</p>' +
        '<button>Ho capito</button></div>' + GAME_MAIN), 'init');
      await page.waitForTimeout(2800);
      const r = await page.evaluate(() => ({
        notice: visEl(document.querySelector('.adblock-notice')),
        article: visEl(document.getElementById('article')),
        paywall: visEl(document.getElementById('paywall'))
      }));
      check('anti-adblock: banner rimosso', !r.notice);
      check('anti-adblock: articolo intatto', r.article);
      check('anti-adblock: paywall NON aggirato (resta)', r.paywall);
      check('anti-adblock: conteggio ads esatto = 1',
        await adsTotal(page) === 1, String(await adsTotal(page)));
      await page.close();
    }
    /* 10) Falsi positivi e contenuto gioco mai rimosso. */
    {
      const page = await makePage(adPageHtml(
        '<main id="game">' +
        '<header class="site-header" style="height:60px">' +
        '<nav><a href="#home">Home</a> <a href="#classifica">Classifica</a>' +
        '</nav></header>' +
        '<div class="shadow-card" style="height:80px">Carta con ombra</div>' +
        '<div class="download-banner" style="width:728px;height:90px">' +
        'Scarica l\'app del gioco <button>Download</button></div>' +
        '<div class="leaderboard" style="width:728px;height:90px">' +
        'Classifica: Filippo 10 punti, Marco 8 punti, Luca 5 punti</div>' +
        '<div class="banner" style="width:728px;height:90px">' +
        '<h2>Torneo daily di oggi</h2></div>' +
        '<div class="sticky-toolbar" style="position:sticky;top:0;' +
        'height:48px;background:#fff">Strumenti ' +
        '<button>Serie</button><button>Statistiche</button></div>' +
        '<div class="interstitial" style="height:120px">' +
        '<p>Domanda bonus tra un livello e l\'altro.</p>' +
        '<button>Rispondi</button></div>' +
        '<div class="ad-container"><canvas id="gamecanvas" width="300" ' +
        'height="200"></canvas><p>Domanda sul canvas del gioco.</p></div>' +
        '<div class="ad-slot"><label>La tua risposta ' +
        '<input id="answer-input" type="text"></label></div>' +
        '<button class="ad-banner" id="play">Gioca</button>' +
        '<div class="ad"><p>Domanda del giorno: quale squadra ha vinto ' +
        'ieri sera in campionato?</p><button>Rispondi</button></div>' +
        '<div class="sponsored"><video id="gamevideo" width="320" ' +
        'height="180"></video><select id="gamesel"><option>A</option>' +
        '</select><textarea id="gametext"></textarea></div>' +
        '<script>window.__play=0;document.getElementById("play")' +
        '.addEventListener("click",function(){window.__play++;});</script>' +
        '</main>'), 'init');
      await page.waitForTimeout(3200);
      const r = await page.evaluate(() => {
        const has = sel => visEl(document.querySelector(sel));
        const visible = sel => {
          const el = document.querySelector(sel);
          return !!el && el.getBoundingClientRect().height > 0 &&
            getComputedStyle(el).display !== 'none';
        };
        return {
          header: visible('.site-header'), shadow: visible('.shadow-card'),
          download: visible('.download-banner'),
          leaderboard: visible('.leaderboard'), banner: visible('.banner'),
          toolbar: visible('.sticky-toolbar'),
          interstitial: visible('.interstitial'),
          adContainer: has('.ad-container'), canvas: visible('#gamecanvas'),
          adSlot: has('.ad-slot'), input: visible('#answer-input'),
          playButton: visible('#play'), adQuestion: has('.ad'),
          sponsored: has('.sponsored'), video: has('#gamevideo'),
          select: has('#gamesel'), textarea: has('#gametext')
        };
      });
      check('falsi positivi: header/shadow/download intatti',
        r.header && r.shadow && r.download, JSON.stringify(r));
      check('falsi positivi: leaderboard/banner/toolbar/interstitial gioco intatti',
        r.leaderboard && r.banner && r.toolbar && r.interstitial);
      check('protetti: canvas in ad-container mai rimosso',
        r.adContainer && r.canvas);
      check('protetti: input in ad-slot mai rimosso', r.adSlot && r.input);
      check('protetti: button.ad-banner mai rimosso', r.playButton);
      check('protetti: div.ad con domanda e pulsante intatto', r.adQuestion);
      check('protetti: video/select/textarea in sponsored intatti',
        r.sponsored && r.video && r.select && r.textarea);
      await page.click('#play');
      check('protetti: pulsante gioco cliccabile',
        await page.evaluate(() => window.__play) === 1);
      check('falsi positivi: conteggio ads esatto = 0',
        await adsTotal(page) === 0, String(await adsTotal(page)));
      await page.close();
    }

    /* 11) Vendor: taboola/outbrain/criteo/GPT/data-ad/sponsored/native. */
    {
      const page = await makePage(adPageHtml(
        GAME_MAIN +
        '<div class="taboola"><a href="https://example.com/1">' +
        'Titolo sponsorizzato uno</a><a href="https://example.com/2">' +
        'Titolo sponsorizzato due</a></div>' +
        '<div class="outbrain"><a href="https://example.com/3">' +
        'Altro titolo sponsor</a></div>' +
        '<div id="criteo-slot" style="width:300px;height:250px"></div>' +
        '<div class="google-auto-placed">' +
        '<ins class="adsbygoogle" style="display:block;width:728px;' +
        'height:90px"></ins></div>' +
        '<div id="div-gpt-ad-123456-0" style="width:300px;height:250px"></div>' +
        '<div data-ad-slot="987654" style="min-height:250px;background:#eee"></div>' +
        '<div class="sponsored-content">Contenuto sponsorizzato: offerta</div>' +
        '<div id="google_ads_iframe_1" style="width:300px;height:250px"></div>' +
        '<section class="native-ad"><a href="https://example.com/4">' +
        'Offerta nativa</a></section>'), 'init');
      await page.waitForTimeout(2800);
      const r = await page.evaluate(() => {
        const has = sel => visEl(document.querySelector(sel));
        return {
          taboola: has('.taboola'), outbrain: has('.outbrain'),
          criteo: has('#criteo-slot'), autoPlaced: has('.google-auto-placed'),
          gpt: has('#div-gpt-ad-123456-0'),
          dataAd: has('[data-ad-slot]'),
          sponsored: has('.sponsored-content'),
          googleAds: has('#google_ads_iframe_1'),
          nativeAd: has('.native-ad'), game: has('#game')
        };
      });
      check('vendor: taboola/outbrain/criteo rimossi',
        !r.taboola && !r.outbrain && !r.criteo, JSON.stringify(r));
      check('vendor: google-auto-placed/div-gpt-ad/google_ads rimossi',
        !r.autoPlaced && !r.gpt && !r.googleAds);
      check('vendor: data-ad-slot/sponsored-content/native-ad rimossi',
        !r.dataAd && !r.sponsored && !r.nativeAd);
      check('vendor: gioco intatto', r.game);
      check('vendor: conteggio ads esatto = 9',
        await adsTotal(page) === 9, String(await adsTotal(page)));
      await page.close();
    }

    /* 12) Wrapper vuoti riservati (ad bloccata in rete): nessun residuo. */
    {
      const page = await makePage(adPageHtml(
        '<div class="ad-wrapper" style="min-height:250px;margin:20px 0;' +
        'background:#eee"></div>' +
        '<div class="leaderboard-ad" style="width:728px;height:90px;' +
        'background:#ddd"></div>' +
        '<div class="ad-placeholder" style="min-height:90px;background:#eee"></div>' +
        '<div class="mpu" style="width:300px;height:250px;background:#ddd"></div>' +
        '<div class="skyscraper" style="width:160px;height:600px;' +
        'background:#eee"></div>' +
        '<p id="marker" style="height:40px">Contenuto vero</p>'), 'init');
      await page.waitForTimeout(2800);
      const r = await page.evaluate(() => ({
        leftovers: visCount('.ad-wrapper,.leaderboard-ad,.ad-placeholder,.mpu,.skyscraper'),
        markerTop: document.getElementById('marker').offsetTop
      }));
      check('vuoti riservati: nessun riquadro residuo', r.leftovers === 0,
        JSON.stringify(r));
      check('vuoti riservati: contenuto a 0', r.markerTop === 0,
        String(r.markerTop));
      check('vuoti riservati: conteggio ads esatto = 5',
        await adsTotal(page) === 5, String(await adsTotal(page)));
      await page.close();
    }

    /* 13) Conteggio esatto: wrapper generico 2 slot, sidebar 1, ins 1. */
    {
      const page = await makePage(adPageHtml(
        GAME_MAIN +
        '<div id="wrap-generic" style="min-height:200px;background:#eee">' +
        '<div class="ad-slot" style="height:100px">Offerta uno</div>' +
        '<div class="ad-banner" style="height:90px">Offerta due</div></div>' +
        '<div class="ad-sidebar"><div class="ad-slot">Offerta tre</div>' +
        '<div class="ad-slot">Offerta quattro</div></div>' +
        '<ins class="adsbygoogle" style="display:block;width:300px;' +
        'height:250px"></ins>'), 'init');
      await page.waitForTimeout(2800);
      let r = await page.evaluate(() => ({
        wrap: visEl(document.getElementById('wrap-generic')),
        sidebar: visEl(document.querySelector('.ad-sidebar')),
        slots: visCount('.ad-slot,.ad-banner'),
        ins: visEl(document.querySelector('ins.adsbygoogle'))
      }));
      check('conteggio: wrapper generico collassato dopo gli slot', !r.wrap);
      check('conteggio: sidebar e slot rimossi', !r.sidebar && r.slots === 0);
      check('conteggio: ins rimosso', !r.ins);
      check('conteggio: totale esatto = 4 (2 slot + 1 sidebar + 1 ins)',
        await adsTotal(page) === 4, String(await adsTotal(page)));
      // Mutazioni del gioco e resize non devono ricontare nulla.
      await page.evaluate(() => {
        document.querySelector('#game h1').textContent = 'Il gioco aggiornato';
        window.dispatchEvent(new Event('resize'));
      });
      await page.waitForTimeout(2800);
      check('conteggio: nessun doppio conteggio dopo mutazione/resize',
        await adsTotal(page) === 4, String(await adsTotal(page)));
      await page.close();
    }

    /* 14) Etichetta Advertisement + riquadro vuoto standard in feed. */
    {
      const page = await makePage(adPageHtml(
        '<div id="feed"><p style="height:40px">Paragrafo vero.</p>' +
        '<span class="ad-label">Advertisement</span>' +
        '<div id="empty-box" style="width:300px;height:250px;' +
        'background:#e5e5e5"></div>' +
        '<p id="after" style="height:40px">Dopo la pubblicità.</p></div>'),
        'init');
      await page.waitForTimeout(2800);
      const r = await page.evaluate(() => ({
        label: visEl(document.querySelector('.ad-label')),
        box: visEl(document.getElementById('empty-box')),
        afterTop: document.getElementById('after').offsetTop,
        feed: visEl(document.getElementById('feed'))
      }));
      check('etichetta+box: etichetta e riquadro vuoto rimossi',
        !r.label && !r.box, JSON.stringify(r));
      check('etichetta+box: layout richiuso (dopo a 40), feed intatto',
        r.afterTop === 40 && r.feed, JSON.stringify(r));
      check('etichetta+box: conteggio ads esatto = 2',
        await adsTotal(page) === 2, String(await adsTotal(page)));
      await page.close();
    }

    /* 15) Ad in shadow DOM aperto. */
    {
      const page = await makePage(adPageHtml(
        GAME_MAIN + '<div id="shadow-host"></div>' +
        '<script>var root=document.getElementById("shadow-host")' +
        '.attachShadow({mode:"open"});root.innerHTML=' +
        '\'<div class="ad-banner" style="height:90px;background:#c00">' +
        'Sponsor shadow</div><p>Testo vero shadow</p>\';</script>'), 'init');
      await page.waitForTimeout(3200);
      const r = await page.evaluate(() => {
        const host = document.getElementById('shadow-host');
        return {
          host: !!host,
          banner: visEl(host && host.shadowRoot &&
            host.shadowRoot.querySelector('.ad-banner')),
          text: !!(host && host.shadowRoot &&
            host.shadowRoot.querySelector('p'))
        };
      });
      check('shadow DOM: ad rimossa, host e testo vero intatti',
        r.host && !r.banner && r.text, JSON.stringify(r));
      check('shadow DOM: conteggio ads esatto = 1',
        await adsTotal(page) === 1, String(await adsTotal(page)));
      await page.close();
    }

    /* 16) Griglia: colonna ads rimossa, niente track vuoto. */
    {
      const page = await makePage(adPageHtml(
        '<div id="grid" style="display:grid;' +
        'grid-template-columns:1fr 320px">' +
        '<main id="game" style="height:300px"><h1>Gioco</h1></main>' +
        '<aside id="side" style="width:320px;padding:10px;background:#eee">' +
        '<div class="ad-slot" style="width:300px;height:600px">Sponsor</div>' +
        '</aside></div>'), 'init');
      await page.waitForTimeout(2800);
      const r = await page.evaluate(() => ({
        side: visEl(document.getElementById('side')),
        gameWidth: document.getElementById('game').getBoundingClientRect().width,
        columns: getComputedStyle(document.getElementById('grid'))
          .gridTemplateColumns
      }));
      check('griglia colonna: aside ads rimosso', !r.side);
      check('griglia colonna: gioco allargato a 1000px (track sparito)',
        r.gameWidth === 1000, JSON.stringify(r));
      check('griglia colonna: conteggio ads esatto = 1',
        await adsTotal(page) === 1);
      await page.close();
    }

    /* 16b) Griglia: riga banner rimossa. */
    {
      const page = await makePage(adPageHtml(
        '<div id="grid" style="display:grid;grid-template-rows:110px 200px">' +
        '<div class="ad-banner" style="height:110px;background:#c00">' +
        'Sponsor</div>' +
        '<main id="game"><h1>Gioco</h1></main></div>'), 'init');
      await page.waitForTimeout(2800);
      const r = await page.evaluate(() => ({
        banner: visEl(document.querySelector('.ad-banner')),
        gameTop: document.getElementById('game').getBoundingClientRect().top
      }));
      check('griglia riga: banner rimosso e gioco a 0',
        !r.banner && r.gameTop === 0, JSON.stringify(r));
      await page.close();
    }

    /* 17) Min-height riservato su contenitore con contenuto vero. */
    {
      const page = await makePage(adPageHtml(
        '<div id="hero" style="min-height:300px;background:#f5f5f5">' +
        '<h2 style="height:40px">Titolo vero</h2>' +
        '<div class="ad-slot" style="height:250px;background:#c00">' +
        'Sponsor</div></div>' +
        '<p id="after" style="height:40px">Dopo</p>'), 'manual');
      const before = await page.evaluate(() => ({
        hero: document.getElementById('hero').offsetHeight,
        after: document.getElementById('after').offsetTop
      }));
      check('hero: prima altezza 300, dopo a 300',
        before.hero === 300 && before.after === 300, JSON.stringify(before));
      await page.addScriptTag({ content: protectionSource });
      await page.waitForTimeout(2800);
      const after = await page.evaluate(() => ({
        slot: visEl(document.querySelector('.ad-slot')),
        hero: document.getElementById('hero').offsetHeight,
        title: visEl(document.querySelector('#hero h2')),
        afterTop: document.getElementById('after').offsetTop
      }));
      check('hero: slot rimosso, titolo intatto', !after.slot && after.title);
      check('hero: min-height riservato azzerato, altezza 40',
        after.hero === 40 && after.afterTop === 40, JSON.stringify(after));
      check('hero: conteggio ads esatto = 1', await adsTotal(page) === 1);
      await page.close();
    }

    /* 18) Body position:fixed spinto da anchor top. */
    {
      const page = await makePage(adPageHtml(
        '<div class="anchor-ad" style="position:fixed;top:0;left:0;' +
        'right:0;height:90px;background:#c00">Anchor</div>' + GAME_MAIN,
        { bodyAttrs: ' style="position:fixed;top:-90px;width:100%"' }),
        'init');
      await page.waitForTimeout(2800);
      const r = await page.evaluate(() => ({
        anchor: visEl(document.querySelector('.anchor-ad')),
        position: document.body.style.position,
        top: document.body.style.top
      }));
      check('body fixed: anchor rimossa', !r.anchor);
      check('body fixed: position/top ripristinati',
        r.position === '' && r.top === '', JSON.stringify(r));
      await page.click('#play');
      check('body fixed: gioco cliccabile',
        await page.evaluate(() => window.__play) === 1);
      await page.close();
    }

    /* 19) Overlay generico con iframe ads + anti-adblock solo testuale. */
    {
      const page = await makePage(adPageHtml(
        GAME_MAIN +
        '<div id="generic-overlay" class="overlay" style="position:fixed;' +
        'inset:0;z-index:9998;background:rgba(0,0,0,.7)">' +
        '<button>Close</button>' +
        '<iframe width="336" height="280" ' +
        'src="https://pagead2.googlesyndication.com/pagead/ads"></iframe></div>' +
        '<div id="text-antiadblock" style="position:fixed;bottom:0;' +
        'left:0;right:0;height:70px;background:#222;color:#fff">' +
        '<p>Please disable your ad blocker to continue.</p></div>'), 'init');
      await page.waitForTimeout(2800);
      const r = await page.evaluate(() => ({
        overlay: visEl(document.getElementById('generic-overlay')),
        notice: visEl(document.getElementById('text-antiadblock'))
      }));
      check('overlay generico: rimosso (conteneva iframe ads)', !r.overlay);
      check('anti-adblock testuale: banner rimosso', !r.notice);
      await page.click('#play');
      check('overlay generico: gioco cliccabile',
        await page.evaluate(() => window.__play) === 1);
      check('overlay+anti-adblock: conteggio ads esatto = 2',
        await adsTotal(page) === 2, String(await adsTotal(page)));
      await page.close();
    }

    /* 20) Dimensioni iframe standard varie + vendor extra. */
    {
      const sizes = [[970, 250], [336, 280], [160, 600], [468, 60],
        [320, 100], [300, 600]];
      const iframes = sizes.map((s, i) =>
        '<iframe id="sz' + i + '" class="banner-frame" width="' + s[0] +
        '" height="' + s[1] + '" src="about:blank"></iframe>').join('');
      const page = await makePage(adPageHtml(
        GAME_MAIN + iframes +
        '<div id="ezoic-pub-ad-placeholder-101" style="min-height:250px"></div>' +
        '<div class="prebid-slot" style="width:300px;height:250px"></div>' +
        '<div class="medianet" style="width:300px;height:250px"></div>' +
        '<div id="google_vignette" style="position:fixed;inset:0;' +
        'z-index:9999;background:#000"><button>Chiudi</button></div>'),
        'init');
      await page.waitForTimeout(2800);
      const r = await page.evaluate(() => ({
        iframes: visCount('iframe'),
        ezoic: visEl(document.getElementById('ezoic-pub-ad-placeholder-101')),
        prebid: visEl(document.querySelector('.prebid-slot')),
        medianet: visEl(document.querySelector('.medianet')),
        vignette: visEl(document.getElementById('google_vignette'))
      }));
      check('dimensioni standard: tutti gli iframe banner rimossi',
        r.iframes === 0, JSON.stringify(r));
      check('vendor extra: ezoic/prebid/medianet/vignette rimossi',
        !r.ezoic && !r.prebid && !r.medianet && !r.vignette);
      check('dimensioni+vendor: conteggio ads esatto = 10',
        await adsTotal(page) === 10, String(await adsTotal(page)));
      await page.close();
    }

    /* 21) Flagle/Raptive fedele: banner sopra board, colonne sticky,
       sticky footer, video flottante, interstitial, iframe vuoti.
       Lo script ads è bloccato a rete (simulato: la route non lo
       esegue e l'URL è nei casi bloccati sopra); gli slot riservati
       già nel markup devono sparire senza riquadri residui. */
    {
      const page = await makePage(adPageHtml(
        '<script src="https://ads.adthrive.com/sites/flagle/ads.min.js"></script>' +
        '<div id="top-wrap" style="min-height:110px;background:#eeeeee;' +
        'margin-bottom:12px;padding:10px 0">' +
        '<div id="adthrive-header" class="adthrive-ad" style="width:728px;' +
        'height:90px;min-height:90px;background:#dddddd;margin:0 auto">' +
        '<iframe width="728" height="90" src="about:blank"></iframe>' +
        '</div></div>' +
        '<div id="flagle-layout" style="display:flex">' +
        '<aside id="col-left" style="width:320px;padding:10px;' +
        'background:#f0f0f0;min-height:620px">' +
        '<div class="raptive-ad" data-adthrive-slot="sidebar-left" ' +
        'style="width:300px;height:600px;background:#dddddd">' +
        '<iframe width="300" height="600" src="about:blank"></iframe>' +
        '</div></aside>' +
        '<main id="game" style="flex:1">' +
        '<h1 style="height:40px">Flagle</h1>' +
        '<div id="board" class="board" style="width:300px;height:300px;' +
        'background:#ffffff;margin:0 auto">?</div>' +
        '<label>Guess <input id="guess" type="text"></label>' +
        '<button id="guess-btn">Guess</button>' +
        '<script>window.__guess=0;document.getElementById("guess-btn")' +
        '.addEventListener("click",function(){window.__guess++;});</script>' +
        '</main>' +
        '<aside id="col-right" style="width:320px;padding:10px;' +
        'background:#f0f0f0;min-height:620px">' +
        '<div style="position:sticky;top:0">' +
        '<div id="adthrive-sidebar" class="adthrive-ad" style="width:300px;' +
        'height:600px;background:#dddddd">' +
        '<iframe width="300" height="600" src="about:blank"></iframe>' +
        '</div></div></aside></div>' +
        '<div id="adthrive-sticky-footer" class="adthrive-sticky-footer" ' +
        'style="position:fixed;bottom:0;left:0;right:0;height:90px;' +
        'background:#cccccc">' +
        '<iframe width="728" height="90" src="about:blank" ' +
        'style="display:block;margin:0 auto"></iframe></div>' +
        '<div class="raptive-player-sticky" style="position:fixed;right:0;' +
        'bottom:100px;width:320px;height:180px;background:#bbbbbb">' +
        '<video width="320" height="180"></video>' +
        '<button>Close</button></div>' +
        '<div id="adthrive-interstitial" style="position:fixed;inset:0;' +
        'z-index:9999;background:rgba(0,0,0,.8)">' +
        '<button>Chiudi</button>' +
        '<iframe width="320" height="480" src="about:blank"></iframe></div>',
        { bodyAttrs: ' style="padding-bottom:100px" ' +
            'class="has-adthrive-sticky-footer"' }), 'manual');
      const before = await page.evaluate(() => {
        const board = document.getElementById('board').getBoundingClientRect();
        return {
          layoutTop: document.getElementById('flagle-layout').offsetTop,
          boardTop: board.top, boardCenter: board.left + board.width / 2,
          bodyPadding: getComputedStyle(document.body).paddingBottom,
          adthriveLoaded: typeof window.adthrive !== 'undefined',
          slots: document.querySelectorAll(
            '.adthrive-ad,.raptive-ad,#adthrive-sticky-footer,' +
            '.raptive-player-sticky,#adthrive-interstitial').length
        };
      });
      check('Flagle: prima layout spinto a 122, board a 162 e centrata',
        before.layoutTop === 122 && before.boardTop === 162 &&
        before.boardCenter === 500, JSON.stringify(before));
      check('Flagle: prima 6 slot Raptive e padding sticky footer',
        before.slots === 6 && before.bodyPadding === '100px',
        JSON.stringify(before));
      check('Flagle: script ads bloccato a rete (mai eseguito)',
        !before.adthriveLoaded);
      await page.addScriptTag({ content: protectionSource });
      await page.waitForTimeout(3200);
      const after = await page.evaluate(() => {
        const board = document.getElementById('board').getBoundingClientRect();
        return {
          topWrap: visEl(document.getElementById('top-wrap')),
          colLeft: visEl(document.getElementById('col-left')),
          colRight: visEl(document.getElementById('col-right')),
          slots: visCount(
            '.adthrive-ad,.raptive-ad,#adthrive-sticky-footer,' +
            '.raptive-player-sticky,#adthrive-interstitial'),
          iframes: visCount('iframe'),
          videos: visCount('video'),
          layoutTop: document.getElementById('flagle-layout').offsetTop,
          boardTop: board.top, boardCenter: board.left + board.width / 2,
          gameWidth: document.getElementById('game')
            .getBoundingClientRect().width,
          bodyPadding: getComputedStyle(document.body).paddingBottom,
          bodyClass: document.body.className,
          guessPresent: visEl(document.getElementById('guess'))
        };
      });
      check('Flagle: nessun riquadro residuo (wrap/colonne/slot/iframe/video)',
        !after.topWrap && !after.colLeft && !after.colRight &&
        after.slots === 0 && after.iframes === 0 && after.videos === 0,
        JSON.stringify(after));
      check('Flagle: layout richiuso, board a 40 centrata, gioco 1000px',
        after.layoutTop === 0 && after.boardTop === 40 &&
        after.boardCenter === 500 && after.gameWidth === 1000,
        JSON.stringify(after));
      check('Flagle: padding/classe sticky footer ripristinati',
        after.bodyPadding === '0px' &&
        after.bodyClass.indexOf('has-adthrive-sticky-footer') === -1,
        JSON.stringify(after));
      await page.fill('#guess', 'Italy');
      await page.click('#guess-btn');
      check('Flagle: input guess intatto e funzionante',
        after.guessPresent &&
        await page.evaluate(() =>
          window.__guess === 1 &&
          document.getElementById('guess').value === 'Italy'));
      check('Flagle: conteggio ads esatto = 6',
        await adsTotal(page) === 6, String(await adsTotal(page)));
      await page.close();
    }

    /* 22) Mediavine/Ezoic/generico: mv-ad-box, placeholder Ezoic,
       wrapper riservato senza token sopra la board, data-* vendor,
       playlist sticky senza nome vendor, adhesion footer. */
    {
      const page = await makePage(adPageHtml(
        '<main id="game"><h1 style="height:40px">Gioco</h1>' +
        '<div id="generic-top" class="mx-auto" style="width:728px;' +
        'height:90px;min-height:90px;background:#e5e5e5;margin:0 auto"></div>' +
        '<div id="board" class="board" style="width:300px;height:300px;' +
        'background:#ffffff;margin:0 auto">?</div>' +
        '<label>Guess <input id="guess" type="text"></label>' +
        '<button id="guess-btn">Guess</button>' +
        '<script>window.__guess=0;document.getElementById("guess-btn")' +
        '.addEventListener("click",function(){window.__guess++;});</script>' +
        '</main>' +
        '<div id="mv-wrap" style="min-height:280px;background:#fafafa;' +
        'padding:15px 0"><div class="mv-ad-box" style="width:300px;' +
        'height:250px;background:#f0f0f0;margin:0 auto">' +
        '<div class="adunitwrapper mv-native-size" style="width:300px;' +
        'height:250px"><iframe width="300" height="250" ' +
        'src="about:blank"></iframe></div></div></div>' +
        '<div id="ezoic-wrap" style="min-height:270px;background:#eeeeee;' +
        'padding:10px 0">' +
        '<div id="ezoic-pub-ad-placeholder-101" style="width:728px;' +
        'height:250px;min-height:250px;background:#dddddd;' +
        'margin:0 auto"></div></div>' +
        '<div data-raptive-placeholder="header" style="width:728px;' +
        'height:90px;min-height:90px;background:#dddddd"></div>' +
        '<div data-mediavine-ad="sidebar" style="width:300px;height:600px;' +
        'background:#dddddd"></div>' +
        '<div class="sticky-playlist-player" style="position:fixed;right:0;' +
        'bottom:0;width:320px;height:180px;background:#bbbbbb">' +
        '<video width="320" height="180"></video>' +
        '<button>Close</button></div>' +
        '<div class="adhesion" style="position:fixed;bottom:0;left:0;' +
        'right:0;height:90px;background:#cccccc"></div>' +
        '<p id="after" style="height:40px">Contenuto vero</p>'), 'manual');
      const before = await page.evaluate(() => ({
        boardTop: document.getElementById('board').getBoundingClientRect().top,
        afterTop: document.getElementById('after').offsetTop
      }));
      check('Mediavine/Ezoic: prima board spinta a 130 dal generico',
        before.boardTop === 130, JSON.stringify(before));
      await page.addScriptTag({ content: protectionSource });
      await page.waitForTimeout(3200);
      const after = await page.evaluate(() => ({
        generic: visEl(document.getElementById('generic-top')),
        mvWrap: visEl(document.getElementById('mv-wrap')),
        mvBox: visEl(document.querySelector('.mv-ad-box')),
        ezoicWrap: visEl(document.getElementById('ezoic-wrap')),
        ezoic: visEl(document.getElementById('ezoic-pub-ad-placeholder-101')),
        dataSlots: visCount('[data-raptive-placeholder],[data-mediavine-ad]'),
        playlist: visEl(document.querySelector('.sticky-playlist-player')),
        adhesion: visEl(document.querySelector('.adhesion')),
        iframes: visCount('iframe'),
        videos: visCount('video'),
        boardTop: document.getElementById('board').getBoundingClientRect().top,
        afterTop: document.getElementById('after').offsetTop,
        afterPresent: visEl(document.getElementById('after'))
      }));
      check('Mediavine/Ezoic: nessun riquadro residuo',
        !after.generic && !after.mvWrap && !after.mvBox &&
        !after.ezoicWrap && !after.ezoic && after.dataSlots === 0 &&
        !after.playlist && !after.adhesion && after.iframes === 0 &&
        after.videos === 0, JSON.stringify(after));
      check('Mediavine/Ezoic: layout richiuso (board 40, delta 1330)',
        after.boardTop === 40 &&
        before.afterTop - after.afterTop === 1330 && after.afterPresent,
        JSON.stringify({ before, after }));
      await page.fill('#guess', 'Italy');
      await page.click('#guess-btn');
      check('Mediavine/Ezoic: input guess funzionante',
        await page.evaluate(() => window.__guess) === 1);
      check('Mediavine/Ezoic: conteggio ads esatto = 7',
        await adsTotal(page) === 7, String(await adsTotal(page)));
      await page.close();
    }

    /* 23) Falsi positivi vendor/generico: contenuto gioco mai rimosso. */
    {
      const page = await makePage(adPageHtml(
        '<main id="game">' +
        '<header class="site-header" style="height:60px"><nav>' +
        '<a href="#home">Home</a></nav></header>' +
        '<div class="shadow-download-header" style="width:728px;' +
        'height:90px;min-height:90px;background:#eeeeee"></div>' +
        '<div class="board" style="width:300px;height:300px;' +
        'background:#ffffff;margin:0 auto">Board</div>' +
        '<div class="adthrive-ad" id="vendor-canvas">' +
        '<canvas id="gamecanvas" width="300" height="200"></canvas>' +
        '<input id="guess2" type="text"></div>' +
        '<div class="raptive-ad" id="vendor-game-button">' +
        '<p>Domanda del giorno: indovina la bandiera</p>' +
        '<button>Gioca ora</button></div>' +
        '<div class="sponsored"><video id="gamevideo2" width="320" ' +
        'height="180"></video></div>' +
        '<div class="content_hint"></div>' +
        '<button id="play">Gioca</button>' +
        '<script>window.__play=0;document.getElementById("play")' +
        '.addEventListener("click",function(){window.__play++;});</script>' +
        '</main>'), 'init');
      await page.waitForTimeout(3200);
      const r = await page.evaluate(() => {
        const has = sel => visEl(document.querySelector(sel));
        const shown = sel => {
          const el = document.querySelector(sel);
          return !!el && getComputedStyle(el).display !== 'none';
        };
        return {
          header: shown('.site-header'),
          shadowDownload: shown('.shadow-download-header'),
          board: shown('.board'),
          vendorCanvas: has('#vendor-canvas'),
          canvasShown: shown('#gamecanvas'),
          inputShown: shown('#guess2'),
          vendorGameButton: has('#vendor-game-button'),
          gameVideo: has('#gamevideo2'),
          contentHint: shown('.content_hint')
        };
      });
      check('falsi positivi vendor: header/shadow-download/board intatti',
        r.header && r.shadowDownload && r.board, JSON.stringify(r));
      check('falsi positivi vendor: canvas/input in slot vendor intatti',
        r.vendorCanvas && r.canvasShown && r.inputShown);
      check('falsi positivi vendor: pulsante gioco/video/hint intatti',
        r.vendorGameButton && r.gameVideo && r.contentHint);
      await page.click('#play');
      check('falsi positivi vendor: pulsante gioco cliccabile',
        await page.evaluate(() => window.__play) === 1);
      check('falsi positivi vendor: conteggio ads esatto = 0',
        await adsTotal(page) === 0, String(await adsTotal(page)));
      await page.close();
    }

    /* 24) Angle/Snigel: slot adngin-* riservati max w/h anti-CLS
       (leaderboard sopra + sidebar), wrapper collassati. */
    {
      const page = await makePage(adPageHtml(
        '<script src="https://cdn.snigelweb.com/adengine/angle.wtf/loader.js"></script>' +
        '<div id="top-wrap" style="min-height:105px;background:#eeeeee;' +
        'margin-bottom:20px">' +
        '<div id="adngin-topleaderboard-0" style="width:728px;height:90px;' +
        'max-width:728px;max-height:90px;background:#dddddd;margin:0 auto">' +
        '<span>Advertisement</span>' +
        '<iframe width="728" height="90" src="about:blank"></iframe>' +
        '</div></div>' +
        '<div id="angle-layout" style="display:flex">' +
        '<main id="game" style="flex:1"><h1 style="height:40px">Angle</h1>' +
        '<div id="board" class="board" style="width:300px;height:300px;' +
        'background:#ffffff;margin:0 auto">45°</div>' +
        '<button id="guess-btn">Guess</button>' +
        '<script>window.__guess=0;document.getElementById("guess-btn")' +
        '.addEventListener("click",function(){window.__guess++;});</script>' +
        '</main>' +
        '<aside id="side-wrap" style="width:320px;padding:10px;' +
        'background:#f0f0f0;min-height:620px">' +
        '<div id="adngin-sidebar_2-0" style="width:300px;height:600px;' +
        'max-width:300px;max-height:600px;background:#dddddd">' +
        '<iframe width="300" height="600" src="about:blank"></iframe>' +
        '</div></aside></div>'), 'manual');
      const before = await page.evaluate(() => {
        const board = document.getElementById('board').getBoundingClientRect();
        return {
          layoutTop: document.getElementById('angle-layout').offsetTop,
          gameWidth: document.getElementById('game').getBoundingClientRect().width,
          boardCenter: board.left + board.width / 2,
          slots: visCount('[id^="adngin-"]')
        };
      });
      check('Angle Snigel: prima layout a 125, gioco 680px, 2 slot adngin',
        before.layoutTop === 125 && before.gameWidth === 680 &&
        before.slots === 2, JSON.stringify(before));
      await page.addScriptTag({ content: protectionSource });
      await page.waitForTimeout(3200);
      const after = await page.evaluate(() => {
        const board = document.getElementById('board').getBoundingClientRect();
        return {
          topWrap: visEl(document.getElementById('top-wrap')),
          sideWrap: visEl(document.getElementById('side-wrap')),
          slots: visCount('[id^="adngin-"]'),
          iframes: visCount('iframe'),
          layoutTop: document.getElementById('angle-layout').offsetTop,
          gameWidth: document.getElementById('game').getBoundingClientRect().width,
          boardTop: board.top, boardCenter: board.left + board.width / 2
        };
      });
      check('Angle Snigel: slot adngin e wrapper rimossi, nessun residuo',
        !after.topWrap && !after.sideWrap && after.slots === 0 &&
        after.iframes === 0, JSON.stringify(after));
      check('Angle Snigel: layout richiuso (0, gioco 1000px, board centrata)',
        after.layoutTop === 0 && after.gameWidth === 1000 &&
        after.boardTop === 40 && after.boardCenter === 500,
        JSON.stringify(after));
      await page.click('#guess-btn');
      check('Angle Snigel: gioco intatto e cliccabile',
        await page.evaluate(() => window.__guess) === 1);
      check('Angle Snigel: conteggio ads esatto = 2',
        await adsTotal(page) === 2, String(await adsTotal(page)));
      await page.close();
    }

    /* 25) Freestar GuessTheHouse: .menu-ad (src /ads/), sticky footer
       pub.network, muro anti-adblock btloader. */
    {
      const page = await makePage(adPageHtml(
        '<script src="https://btloader.com/tag?o=123&upapi=true"></script>' +
        '<div id="menu" style="background:#f5f5f5">' +
        '<nav style="height:40px"><a href="#home">Home</a> ' +
        '<a href="#stats">Stats</a></nav>' +
        '<div class="menu-ad" style="width:300px;height:90px;background:#dddddd">' +
        '<iframe width="300" height="90" ' +
        'src="https://guessthe.house/ads/menu.html"></iframe></div></div>' +
        '<main id="game"><h1 style="height:40px">GuessTheHouse</h1>' +
        '<div id="board" class="board" style="width:300px;height:200px;' +
        'background:#ffffff">Casa</div>' +
        '<label>Prezzo <input id="guess" type="text"></label>' +
        '<button id="guess-btn">Guess</button>' +
        '<script>window.__guess=0;document.getElementById("guess-btn")' +
        '.addEventListener("click",function(){window.__guess++;});</script>' +
        '</main>' +
        '<div class="freestar-sticky-footer" style="position:fixed;bottom:0;' +
        'left:0;right:0;height:90px;background:#cccccc">' +
        '<iframe width="728" height="90" ' +
        'src="https://a.pub.network/guessthehouse/sticky.html" ' +
        'style="display:block;margin:0 auto"></iframe></div>' +
        '<div id="btloader-wall" class="btloader-overlay" ' +
        'style="position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.85);color:#fff">' +
        '<p>Please disable your ad blocker to continue playing.</p>' +
        '<button>Disable adblock</button></div>',
        { bodyAttrs: ' style="padding-bottom:100px" ' +
            'class="has-freestar-sticky-footer"' }), 'manual');
      const before = await page.evaluate(() => ({
        menuHeight: document.getElementById('menu').offsetHeight,
        gameTop: document.getElementById('game').offsetTop,
        menuAd: visEl(document.querySelector('.menu-ad')),
        sticky: visEl(document.querySelector('.freestar-sticky-footer')),
        wall: visEl(document.getElementById('btloader-wall')),
        bodyPadding: getComputedStyle(document.body).paddingBottom
      }));
      check('GuessTheHouse Freestar: prima menu 130, gioco a 130, muro+sticky',
        before.menuHeight === 130 && before.gameTop === 130 &&
        before.menuAd && before.sticky && before.wall &&
        before.bodyPadding === '100px', JSON.stringify(before));
      await page.addScriptTag({ content: protectionSource });
      await page.waitForTimeout(3200);
      const after = await page.evaluate(() => ({
        menuHeight: document.getElementById('menu').offsetHeight,
        gameTop: document.getElementById('game').offsetTop,
        menuAd: visEl(document.querySelector('.menu-ad')),
        sticky: visEl(document.querySelector('.freestar-sticky-footer')),
        wall: visEl(document.getElementById('btloader-wall')),
        iframes: visCount('iframe'),
        nav: visEl(document.querySelector('#menu nav')),
        bodyPadding: getComputedStyle(document.body).paddingBottom,
        bodyClass: document.body.className
      }));
      check('GuessTheHouse Freestar: menu-ad/sticky/muro btloader rimossi',
        !after.menuAd && !after.sticky && !after.wall &&
        after.iframes === 0, JSON.stringify(after));
      check('GuessTheHouse Freestar: layout richiuso (menu 40, gioco a 40)',
        after.menuHeight === 40 && after.gameTop === 40 && after.nav,
        JSON.stringify(after));
      check('GuessTheHouse Freestar: padding/classe sticky ripristinati',
        after.bodyPadding === '0px' &&
        after.bodyClass.indexOf('has-freestar-sticky-footer') === -1,
        JSON.stringify(after));
      await page.fill('#guess', '250000');
      await page.click('#guess-btn');
      check('GuessTheHouse Freestar: input gioco intatto e funzionante',
        await page.evaluate(() =>
          window.__guess === 1 &&
          document.getElementById('guess').value === '250000'));
      check('GuessTheHouse Freestar: conteggio ads esatto = 3',
        await adsTotal(page) === 3, String(await adsTotal(page)));
      await page.close();
    }

    /* 26) Nerdle/Longitude Ads: banner sotto tastiera + ad in modale
       vittoria; board, tastiera e modale intatte. */
    {
      const page = await makePage(adPageHtml(
        '<main id="game"><h1 style="height:40px">Nerdle</h1>' +
        '<div id="board" class="board" style="width:320px;height:240px;' +
        'background:#ffffff">12+34=46</div>' +
        '<div id="keyboard" class="keyboard" style="height:80px">' +
        '<button class="key">1</button><button class="key">2</button>' +
        '<button class="key">+</button><button class="key">=</button>' +
        '<button id="enter-key">Enter</button></div>' +
        '<script>window.__keys=0;document.querySelectorAll(".key,#enter-key")' +
        '.forEach(function(b){b.addEventListener("click",function(){' +
        'window.__keys++;});});</script>' +
        '<div id="banner-wrap" style="min-height:110px;margin:10px 0;' +
        'background:#eeeeee">' +
        '<div id="longitudeads-bottom" class="longitudeads-banner" ' +
        'style="width:728px;height:90px;background:#dddddd;margin:0 auto">' +
        '<iframe width="728" height="90" src="about:blank"></iframe>' +
        '</div></div>' +
        '<div id="victory-modal" class="modal-overlay" ' +
        'style="background:#fafafa;padding:10px">' +
        '<h2 style="height:30px">Hai vinto!</h2>' +
        '<p style="height:20px">Serie daily: 5 — punteggio 100</p>' +
        '<div class="longitudeads-modal-ad" style="width:300px;height:250px;' +
        'background:#dddddd">' +
        '<iframe width="300" height="250" src="about:blank"></iframe></div>' +
        '<button id="replay-btn" style="height:40px">Gioca ancora</button>' +
        '<script>window.__replay=0;document.getElementById("replay-btn")' +
        '.addEventListener("click",function(){window.__replay++;});</script>' +
        '</div></main>'), 'manual');
      const before = await page.evaluate(() => ({
        modalTop: document.getElementById('victory-modal').offsetTop,
        keyboardBottom: document.getElementById('keyboard').offsetTop +
          document.getElementById('keyboard').offsetHeight,
        banner: visEl(document.getElementById('longitudeads-bottom')),
        modalAd: visEl(document.querySelector('.longitudeads-modal-ad'))
      }));
      check('Nerdle Longitude: prima banner+ad modale, modale a 490',
        before.banner && before.modalAd && before.modalTop === 490 &&
        before.keyboardBottom === 360, JSON.stringify(before));
      await page.addScriptTag({ content: protectionSource });
      await page.waitForTimeout(3200);
      const after = await page.evaluate(() => ({
        modalTop: document.getElementById('victory-modal').offsetTop,
        bannerWrap: visEl(document.getElementById('banner-wrap')),
        banner: visEl(document.getElementById('longitudeads-bottom')),
        modalAd: visEl(document.querySelector('.longitudeads-modal-ad')),
        modal: visEl(document.getElementById('victory-modal')),
        board: visEl(document.getElementById('board')),
        keys: document.querySelectorAll('#keyboard button').length,
        iframes: visCount('iframe')
      }));
      check('Nerdle Longitude: banner e ad modale rimossi col wrapper',
        !after.bannerWrap && !after.banner && !after.modalAd &&
        after.iframes === 0, JSON.stringify(after));
      check('Nerdle Longitude: modale richiusa a 360, board/tastiera intatte',
        after.modal && after.modalTop === 360 && after.board &&
        after.keys === 5, JSON.stringify(after));
      await page.click('#enter-key');
      await page.click('#replay-btn');
      check('Nerdle Longitude: tastiera e replay cliccabili',
        await page.evaluate(() =>
          window.__keys === 1 && window.__replay === 1));
      check('Nerdle Longitude: conteggio ads esatto = 2',
        await adsTotal(page) === 2, String(await adsTotal(page)));
      await page.close();
    }

    /* 27) Playwire Rankdle: card Sponsored in-grid tra le carte gioco
       + bottom rail; carte gioco/house/Ko-fi intatte. */
    {
      const page = await makePage(adPageHtml(
        '<main id="game"><h1 style="height:40px">Rankdle</h1>' +
        '<div id="grid" style="display:grid;' +
        'grid-template-columns:repeat(4,1fr)">' +
        '<div class="card game-card" id="card-1" style="height:120px">' +
        'Rank 1 — Italia</div>' +
        '<div class="card" id="sponsored-card" style="height:120px;' +
        'background:#eeeeee"><span>Sponsored</span>' +
        '<a href="https://cdn.intergient.com/click/123">Offerta sponsor</a>' +
        '</div>' +
        '<div class="card game-card" id="card-2" style="height:120px">' +
        'Rank 2 — Francia</div>' +
        '<div class="card game-card" id="card-3" style="height:120px">' +
        'Rank 3 — Spagna</div>' +
        '<div class="card house-promo" id="house-card" style="height:120px">' +
        '<span>Suggerimento</span><a href="/altro-gioco">Prova anche ' +
        'TimeGuessr</a><button>Gioca</button></div>' +
        '<div class="card" id="kofi-card" style="height:120px">' +
        '<a href="https://ko-fi.com/filiquiz">Supportaci su Ko-fi</a></div>' +
        '</div></main>' +
        '<div class="playwire-bottom-rail" style="position:fixed;bottom:0;' +
        'left:0;right:0;height:90px;background:#cccccc">' +
        '<iframe width="728" height="90" ' +
        'src="https://cdn.intergient.com/rail.html" ' +
        'style="display:block;margin:0 auto"></iframe></div>',
        { bodyAttrs: ' style="padding-bottom:90px" ' +
            'class="has-playwire-bottom-rail"' }), 'manual');
      const before = await page.evaluate(() => {
        const c2 = document.getElementById('card-2').getBoundingClientRect();
        const house = document.getElementById('house-card').getBoundingClientRect();
        return {
          card2Left: c2.left, houseTop: house.top,
          sponsored: visEl(document.getElementById('sponsored-card')),
          rail: visEl(document.querySelector('.playwire-bottom-rail')),
          bodyPadding: getComputedStyle(document.body).paddingBottom
        };
      });
      check('Rankdle Playwire: prima card Sponsored in-grid, carta2 a 500',
        before.sponsored && before.rail && before.card2Left === 500 &&
        before.houseTop === 160 && before.bodyPadding === '90px',
        JSON.stringify(before));
      await page.addScriptTag({ content: protectionSource });
      await page.waitForTimeout(3200);
      const after = await page.evaluate(() => {
        const c2 = document.getElementById('card-2').getBoundingClientRect();
        const house = document.getElementById('house-card').getBoundingClientRect();
        return {
          card2Left: c2.left, houseLeft: house.left, houseTop: house.top,
          sponsored: visEl(document.getElementById('sponsored-card')),
          rail: visEl(document.querySelector('.playwire-bottom-rail')),
          gameCards: document.querySelectorAll('.game-card').length,
          houseCard: visEl(document.getElementById('house-card')),
          kofiCard: visEl(document.getElementById('kofi-card')),
          iframes: visCount('iframe'),
          bodyPadding: getComputedStyle(document.body).paddingBottom,
          bodyClass: document.body.className
        };
      });
      check('Rankdle Playwire: card Sponsored e bottom rail rimossi',
        !after.sponsored && !after.rail && after.iframes === 0,
        JSON.stringify(after));
      check('Rankdle Playwire: griglia richiusa (carta2 a 250, house in riga 1)',
        after.card2Left === 250 && after.houseLeft === 750 &&
        after.houseTop === 40, JSON.stringify(after));
      check('Rankdle Playwire: carte gioco/house/Ko-fi intatte, padding ok',
        after.gameCards === 3 && after.houseCard && after.kofiCard &&
        after.bodyPadding === '0px' &&
        after.bodyClass.indexOf('has-playwire-bottom-rail') === -1,
        JSON.stringify(after));
      check('Rankdle Playwire: conteggio ads esatto = 2',
        await adsTotal(page) === 2, String(await adsTotal(page)));
      await page.close();
    }

    /* 28) Mediavine SizeItUp: sticky bottom sopra il pulsante Lock In;
       dopo la rimozione il pulsante è raggiungibile e cliccabile. */
    {
      const page = await makePage(adPageHtml(
        '<main id="game"><h1 style="height:40px">Size It Up</h1>' +
        '<div id="board" class="board" style="width:300px;height:300px;' +
        'background:#ffffff">Quanto è grande?</div>' +
        '<div style="height:350px"></div>' +
        '<button id="lock-in" style="width:200px;height:60px">Lock In</button>' +
        '<script>window.__lock=0;document.getElementById("lock-in")' +
        '.addEventListener("click",function(){window.__lock++;});</script>' +
        '</main>' +
        '<div id="mv-sticky" class="mv-ad-box adhesion" ' +
        'style="position:fixed;bottom:0;left:0;right:0;height:90px;' +
        'background:#cccccc">' +
        '<iframe width="728" height="90" ' +
        'src="https://scripts.mediavine.com/sticky.html" ' +
        'style="display:block;margin:0 auto"></iframe></div>',
        { bodyAttrs: ' style="padding-bottom:90px" ' +
            'class="has-mediavine-sticky"' }), 'manual');
      const before = await page.evaluate(() => {
        const btn = document.getElementById('lock-in').getBoundingClientRect();
        const hit = document.elementFromPoint(
          btn.left + btn.width / 2, btn.top + btn.height / 2);
        return {
          btnTop: btn.top, btnCenterY: btn.top + btn.height / 2,
          hitIsSticky: !!(hit && hit.closest &&
            hit.closest('#mv-sticky')),
          sticky: visEl(document.getElementById('mv-sticky')),
          bodyPadding: getComputedStyle(document.body).paddingBottom
        };
      });
      check('SizeItUp Mediavine: prima sticky copre il centro di Lock In',
        before.sticky && before.hitIsSticky && before.btnTop === 690 &&
        before.bodyPadding === '90px', JSON.stringify(before));
      await page.addScriptTag({ content: protectionSource });
      await page.waitForTimeout(3200);
      const after = await page.evaluate(() => {
        const btn = document.getElementById('lock-in').getBoundingClientRect();
        const hit = document.elementFromPoint(
          btn.left + btn.width / 2, btn.top + btn.height / 2);
        return {
          btnTop: btn.top,
          hitIsButton: hit === document.getElementById('lock-in'),
          sticky: visEl(document.getElementById('mv-sticky')),
          iframes: visCount('iframe'),
          bodyPadding: getComputedStyle(document.body).paddingBottom,
          bodyClass: document.body.className
        };
      });
      check('SizeItUp Mediavine: sticky rimosso, Lock In scoperto',
        !after.sticky && after.iframes === 0 && after.hitIsButton &&
        after.btnTop === 690, JSON.stringify(after));
      check('SizeItUp Mediavine: padding/classe sticky ripristinati',
        after.bodyPadding === '0px' &&
        after.bodyClass.indexOf('has-mediavine-sticky') === -1,
        JSON.stringify(after));
      await page.click('#lock-in');
      check('SizeItUp Mediavine: Lock In cliccabile dopo la rimozione',
        await page.evaluate(() => window.__lock) === 1);
      check('SizeItUp Mediavine: conteggio ads esatto = 1',
        await adsTotal(page) === 1, String(await adsTotal(page)));
      await page.close();
    }

    /* 29) Falsi positivi v3.4.0: Ko-fi, promo house con etichetta
       Sponsored ma link interno, suggerimenti gioco. Nessuno slot
       di rete: niente deve sparire. */
    {
      const page = await makePage(adPageHtml(
        '<main id="game"><h1 style="height:40px">Parola Chiave</h1>' +
        '<div class="sponsored-card support-card" id="kofi-wrap" ' +
        'style="height:80px"><a class="kofi-button" ' +
        'href="https://ko-fi.com/filiquiz">Supportaci su Ko-fi</a></div>' +
        '<div class="card house-promo" id="house-promo" style="height:100px">' +
        '<span>Sponsored</span><a href="/torneo">Prova il nostro torneo</a>' +
        '<button>Gioca</button></div>' +
        '<div class="game-suggestions promo" id="suggestions" ' +
        'style="height:100px"><p>Suggerimenti: altri giochi daily</p>' +
        '<a href="/quiz/jetlagged">JetLagged</a> ' +
        '<a href="/quiz/totoquiz">TotoQuiz</a>' +
        '<button>Gioca ora</button></div>' +
        '<button id="play">Gioca</button>' +
        '<script>window.__play=0;document.getElementById("play")' +
        '.addEventListener("click",function(){window.__play++;});</script>' +
        '</main>'), 'init');
      await page.waitForTimeout(3200);
      const r = await page.evaluate(() => {
        const shown = sel => {
          const el = document.querySelector(sel);
          return !!el && el.getBoundingClientRect().height > 0 &&
            getComputedStyle(el).display !== 'none';
        };
        return {
          kofi: shown('#kofi-wrap'), kofiBtn: shown('.kofi-button'),
          house: shown('#house-promo'),
          suggestions: shown('#suggestions')
        };
      });
      check('falsi positivi v3.4.0: Ko-fi/house promo/suggerimenti intatti',
        r.kofi && r.kofiBtn && r.house && r.suggestions,
        JSON.stringify(r));
      await page.click('#play');
      check('falsi positivi v3.4.0: gioco cliccabile',
        await page.evaluate(() => window.__play) === 1);
      check('falsi positivi v3.4.0: conteggio ads esatto = 0',
        await adsTotal(page) === 0, String(await adsTotal(page)));
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

(async () => {
  try {
    await runBrowserFixture();
    await runAdFixtures();
  } catch (e) {
    failures++;
    console.log('  FAIL fixture Chromium — ' + (e && e.stack || e));
  }
  console.log('\nTotale controlli: ' + checks + ', falliti: ' + failures);
  if (failures > 0) {
    console.log('VERIFICA PROTEZIONE: FALLITA');
    process.exit(1);
  }
  console.log('VERIFICA PROTEZIONE: OK');
})();

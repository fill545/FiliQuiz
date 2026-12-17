/* FiliQuiz — protezione nelle pagine gioco.
 *
 * Da iniettare con AddScriptToExecuteOnDocumentCreatedAsync SOLO nelle
 * pagine dei giochi (mai nel guscio home/barra).
 *
 * Cosa fa:
 *  - notifiche sempre negate in silenzio (Notification.permission =
 *    "denied", requestPermission risolve "denied", push negato);
 *  - banner di consenso mai visibili: cerca le piattaforme note
 *    (OneTrust, Cookiebot, Didomi, Quantcast, TrustArc, Iubenda,
 *    Usercentrics, Sourcepoint, Funding Choices di Google) e i banner
 *    generici cookie/consenso, e clicca SOLO Rifiuta / Reject / Decline /
 *    Solo necessari / Only necessary / Non accetto e equivalenti.
 *    MAI un clic su Accetta/Accept, in nessun caso;
 *  - se non c'è un pulsante di rifiuto (nemmeno dopo aver aperto le
 *    preferenze), nasconde il contenitore e ripristina lo scroll;
 *  - pulizia pubblicitaria completa: i contenitori ads riconosciuti
 *    vengono COLLASSATI (mai rimossi dal DOM: React/Svelte/Vue
 *    tengono riferimenti ai nodi gestiti e rimuoverli rompe il gioco,
 *    casi reali Spotle/Angle/Rankdle; collasso reversibile con
 *    auto-guarigione se dentro compare contenuto di gioco) e i genitori rimasti
 *    vuoti vengono collassati/rimossi a loro volta, azzerando
 *    min-height/height/margin/padding riservati, così il layout si
 *    richiude come se la pubblicità non ci fosse mai stata (niente
 *    riquadri monocolore vuoti dove la rete ha bloccato l'ad);
 *  - riconoscimento prudente, a confini di token su id/class/data-*:
 *    "shadow", "download", "header" NON sono ads; "leaderboard",
 *    "banner", "sticky", "interstitial", "placeholder" da soli non
 *    bastano (possono essere del gioco), servono segnali coerenti
 *    (token ad/ads, dimensioni banner standard, posizione fissa ai
 *    bordi, iframe/ins pubblicitario dentro, vuoto riservato);
 *  - mai rimossi canvas/input/button/select/textarea di gioco,
 *    mai html/body/main, mai contenitori con testo o interattivi di
 *    gioco: nel dubbio si lascia stare. Unica eccezione video/audio:
 *    quello dentro un contenitore vendor/overlay inequivocabile è il
 *    player pubblicitario (es. playlist flottante Raptive), non gioco;
 *  - piattaforme ads gestite (Raptive/AdThrive, Mediavine, Ezoic,
 *    Freestar/Blockthrough, Playwire, Longitude Ads, Venatus,
 *    NitroPay, Snigel/AdEngine (slot adngin-*) e simili): i loro
 *    script sono bloccati a rete in Protection.cs, e qui vengono
 *    rimossi slot/placeholder riservati anti-CLS già nel markup o
 *    creati prima del blocco (banner sopra il gioco, colonne sticky
 *    laterali, sticky footer, video player flottante, interstitial),
 *    compresi iframe creativi vuoti (about:blank) e il <video> del
 *    player pubblicitario dentro un contenitore vendor inequivocabile;
 *    i genitori riservati rimasti vuoti (min-height/sfondo/larghezza di
 *    colonna, anche da CSS e non solo inline, anche in griglia)
 *    collassano e il layout si richiude col gioco centrato;
 *  - overlay/interstitial pubblicitari e banner anti-adblock rimossi
 *    senza cliccare contenuti e senza aggirare alcun paywall;
 *  - osservazione continua (MutationObserver con throttling, scansioni
 *    ravvicinate all'inizio, history SPA/popstate/hashchange/resize)
 *    per le ads iniettate in ritardo;
 *  - segnala i conteggi al guscio con
 *    window.chrome.webview.postMessage({type:"protection",kind,count})
 *    con throttling e tetto massimo. Ogni contenitore ads conta una
 *    volta sola, senza doppi conteggi genitori/figli.
 *
 * Idempotente (flag globale), tutto in try/catch: se qualcosa va storto
 * il gioco continua a funzionare come senza protezione.
 */
(function () {
  'use strict';
  try {
    if (window.__filiQuizProtection) return;
    window.__filiQuizProtection = true;
  } catch (e) { /* continua comunque */ }

  /* ------------------------------------------------------------------ */
  /* Conteggi verso il guscio, con throttling e tetto                   */
  /* ------------------------------------------------------------------ */
  var pending = { consent: 0, ads: 0 };
  var flushTimer = null;
  var messagesSent = 0;
  var MAX_MESSAGES = 200;

  function report(kind, count) {
    try {
      if (!count || count < 1) return;
      pending[kind] += count;
      if (flushTimer || messagesSent >= MAX_MESSAGES) return;
      flushTimer = setTimeout(flushReports, 800);
    } catch (e) { /* mai rompere la pagina per un conteggio */ }
  }

  function flushReports() {
    flushTimer = null;
    try {
      var bridge = window.chrome && window.chrome.webview;
      if (!bridge || typeof bridge.postMessage !== 'function') {
        pending.consent = 0; pending.ads = 0;
        return;
      }
      ['consent', 'ads'].forEach(function (kind) {
        if (pending[kind] > 0 && messagesSent < MAX_MESSAGES) {
          bridge.postMessage({ type: 'protection', kind: kind, count: pending[kind] });
          messagesSent++;
          pending[kind] = 0;
        }
      });
    } catch (e) { /* ignorato di proposito */ }
  }

  /* ------------------------------------------------------------------ */
  /* Notifiche: sempre negate in silenzio, senza rompere chi le chiede   */
  /* ------------------------------------------------------------------ */
  function denyNotifications() {
    try {
      var denied = function () { return Promise.resolve('denied'); };
      function FakeNotification() { /* nessuna notifica, mai */ }
      FakeNotification.permission = 'denied';
      FakeNotification.requestPermission = function (callback) {
        var p = denied();
        if (typeof callback === 'function') {
          p.then(function (r) { try { callback(r); } catch (e) {} });
        }
        return p;
      };
      FakeNotification.maxActions = 0;
      try {
        Object.defineProperty(window, 'Notification', {
          value: FakeNotification, writable: true, configurable: true
        });
      } catch (e) {
        try { window.Notification = FakeNotification; } catch (e2) {}
      }
    } catch (e) { /* ignorato */ }

    try {
      if (navigator.permissions && typeof navigator.permissions.query === 'function') {
        var originalQuery = navigator.permissions.query.bind(navigator.permissions);
        navigator.permissions.query = function (descriptor) {
          try {
            if (descriptor && descriptor.name === 'notifications') {
              return Promise.resolve({
                name: 'notifications',
                state: 'denied',
                onchange: null,
                addEventListener: function () {},
                removeEventListener: function () {},
                dispatchEvent: function () { return false; }
              });
            }
          } catch (e) { /* ricadi sulla query vera */ }
          return originalQuery(descriptor);
        };
      }
    } catch (e) { /* ignorato */ }

    try {
      if (window.PushManager && window.PushManager.prototype) {
        window.PushManager.prototype.subscribe = function () {
          return Promise.reject(new DOMException(
            'Notifiche disattivate in FiliQuiz', 'NotAllowedError'));
        };
      }
    } catch (e) { /* ignorato */ }
  }

  /* ------------------------------------------------------------------ */
  /* Testo e token: confini veri, niente sottostringhe pericolose        */
  /* ------------------------------------------------------------------ */

  function stripAccents(value) {
    try {
      return String(value || '').normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
    } catch (e) { return String(value || ''); }
  }

  function normalizeText(value) {
    return stripAccents(value)
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/[.·•|»«›‹]+$/g, '')
      .trim();
  }

  function elementText(el) {
    try {
      var parts = [
        el.innerText || el.textContent || '',
        el.getAttribute && el.getAttribute('aria-label'),
        el.getAttribute && el.getAttribute('title'),
        el.value || ''
      ];
      return normalizeText(parts.join(' '));
    } catch (e) { return ''; }
  }

  function containsAny(text, phrases) {
    for (var i = 0; i < phrases.length; i++) {
      if (text.indexOf(normalizeText(phrases[i])) !== -1) return true;
    }
    return false;
  }

  // Parti note per scomporre composti tipo "adslot", "bannerad",
  // "stickyad", "googleads". "download" finisce con "ad" ma il prefisso
  // "downlo" non è una parte nota: resta intatto. Idem "shadow",
  // "header", "address", "advance", "adhesive".
  var TOKEN_PARTS = {};
  ('banner container wrapper slot placeholder unit leaderboard mpu ' +
   'skyscraper sticky anchor interstitial box frame zone area block ' +
   'section sidebar header footer top bottom left right center centre ' +
   'infeed feed native promo sponsor sponsored creative network server ' +
   'manager exchange placement position space holder content div element ' +
   'module widget panel card google gpt taboola outbrain criteo ' +
   'doubleclick pubblicita annuncio pubblicitario label close overlay ' +
   'popup modal floating fixed rail column row grid item list player ' +
   'video collapse unitwrapper adhesion outstream hint size stickyfooter ' +
   'menu card tile bottomrail')
    .split(' ').forEach(function (p) { TOKEN_PARTS[p] = true; });

  function expandToken(token, out) {
    out.push(token);
    var rest;
    if (token.length > 4 && token.indexOf('ads') === 0) {
      rest = token.slice(3);
      if (TOKEN_PARTS[rest]) { out.push('ads'); out.push(rest); }
    } else if (token.length > 3 && token.indexOf('ad') === 0) {
      rest = token.slice(2);
      if (TOKEN_PARTS[rest]) { out.push('ad'); out.push(rest); }
    }
    if (token.length > 4 && /ads$/.test(token)) {
      rest = token.slice(0, -3);
      if (TOKEN_PARTS[rest]) { out.push(rest); out.push('ads'); }
    } else if (token.length > 3 && /ad$/.test(token)) {
      rest = token.slice(0, -2);
      if (TOKEN_PARTS[rest]) { out.push(rest); out.push('ad'); }
    }
    if (token === 'googleads') { out.push('google'); out.push('ads'); }
    if (token === 'adblock' || token === 'adblocker') {
      out.push('adblock'); // marcatore anti-adblock, non "ad"+"block"
    }
  }

  // "ad-banner_top" -> [ad,banner,top]; "adSlot" -> [ad,slot];
  // "shadow-card" -> [shadow,card] (nessun token ad).
  function tokensFromString(value) {
    var raw = stripAccents(value)
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .toLowerCase()
      .split(/[^a-z0-9]+/);
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      if (raw[i]) expandToken(raw[i], out);
    }
    return out;
  }

  // Gruppi di token per attributo: le coppie (ad+banner) valgono solo
  // dentro lo stesso id/class/data-*, non a cavallo tra attributi.
  function tokenGroups(el) {
    var groups = [];
    try {
      var id = el.id || (el.getAttribute && el.getAttribute('id'));
      if (id) groups.push(tokensFromString(id));
      var cls = '';
      if (typeof el.className === 'string') cls = el.className;
      else if (el.getAttribute) cls = el.getAttribute('class') || '';
      if (cls) groups.push(tokensFromString(cls));
      var name = el.getAttribute && el.getAttribute('name');
      if (name) groups.push(tokensFromString(name));
      var aria = el.getAttribute && el.getAttribute('aria-label');
      if (aria) groups.push(tokensFromString(aria));
      var title = el.getAttribute && el.getAttribute('title');
      if (title) groups.push(tokensFromString(title));
      if (el.attributes) {
        for (var i = 0; i < el.attributes.length; i++) {
          var attr = el.attributes[i];
          if (attr.name.indexOf('data-') !== 0) continue;
          if (attr.value && attr.value.length <= 80) {
            groups.push(tokensFromString(attr.value));
          }
          // Anche il NOME data-* è un segnale quando dichiara ads o un
          // vendor gestito (data-adthrive-placeholder, data-raptive-*,
          // data-mediavine-ad, data-ad-slot): senza, uno slot Raptive
          // con soli attributi data-* sfuggiva. Confini di token veri:
          // data-address/data-admin/data-advanced/data-adaptive danno
          // token address/admin/advanced/adaptive, mai "ad".
          var nameTokens = tokensFromString(attr.name.slice(5));
          var nameSet = tokenSet([nameTokens]);
          if (nameSet.ad || nameSet.ads || nameSet.advert ||
              nameSet.advertising || nameSet.raptive ||
              nameSet.adthrive || nameSet.cafemedia ||
              nameSet.mediavine || nameSet.ezoic ||
              nameSet.ezstandalone || nameSet.freestar ||
              nameSet.playwire || nameSet.venatus ||
              nameSet.nitropay || nameSet.snigel ||
              nameSet.monumetric || nameSet.publift ||
              nameSet.adpushup || nameSet.setupad ||
              nameSet.monetizemore || nameSet.aditude ||
              nameSet.primis || nameSet.taboola ||
              nameSet.outbrain || nameSet.criteo ||
              nameSet.adngin || nameSet.ezodn ||
              nameSet.btloader || nameSet.blockthrough ||
              nameSet.longitudeads || nameSet.intergient ||
              nameSet.kargo || nameSet.insticator ||
              nameSet.richaudience || nameSet.conversant) {
            groups.push(nameTokens);
          }
        }
      }
    } catch (e) { /* gruppi parziali */ }
    return groups;
  }

  function tokenSet(groups) {
    var set = {};
    groups.forEach(function (g) {
      g.forEach(function (t) { set[t] = true; });
    });
    return set;
  }

  function hasPair(groups, a, b) {
    for (var i = 0; i < groups.length; i++) {
      var g = groups[i];
      for (var j = 0; j + 1 < g.length; j++) {
        if ((g[j] === a && g[j + 1] === b) ||
            (g[j] === b && g[j + 1] === a)) return true;
      }
    }
    return false;
  }

  function hasAnyPair(groups, firsts, seconds) {
    for (var i = 0; i < firsts.length; i++) {
      for (var j = 0; j < seconds.length; j++) {
        if (hasPair(groups, firsts[i], seconds[j])) return true;
      }
    }
    return false;
  }

  /* ------------------------------------------------------------------ */
  /* Consenso: rifiuto sì, accettazione MAI                              */
  /* ------------------------------------------------------------------ */

  var STRONG_REJECT = [
    'senza accettare', 'without accepting', 'without agreeing',
    'continua senza', 'continue without'
  ];

  var REJECT_TEXTS = [
    'rifiuta', 'rifiuta tutto', 'rifiuta tutti', 'rifiuto', 'non accetto',
    'solo necessari', 'solo essenziali', 'solo i necessari',
    'solo cookie necessari', 'solo cookie essenziali',
    'reject', 'reject all', 'decline', 'decline all', 'deny', 'deny all',
    'only necessary', 'necessary only', 'only essential', 'essential only',
    'use only necessary', 'no thanks', 'no, thanks',
    'ablehnen', 'alle ablehnen', 'nur notwendige',
    'refuser', 'tout refuser', 'uniquement nécessaires',
    'rechazar', 'rechazar todo', 'solo necesarias'
  ];

  var ACCEPT_WORDS = [
    'accetta', 'accetto', 'accept', 'agree', 'consenti', 'consent',
    'allow all', 'allow cookies', 'ok,', 'va bene', 'ho capito',
    'akzeptieren', 'accepter', 'aceptar', 'alle zulassen'
  ];

  var MANAGE_TEXTS = [
    'personalizza', 'gestisci', 'preferenze', 'impostazioni cookie',
    'customize', 'customise', 'manage', 'preferences', 'cookie settings',
    'settings', 'einstellungen', 'paramètres', 'configurar'
  ];

  function isRejectButton(el) {
    var text = elementText(el);
    if (!text || text.length > 80) return false;
    if (containsAny(text, STRONG_REJECT)) return true;
    if (containsAny(text, ACCEPT_WORDS)) return false; // MAI Accetta
    return containsAny(text, REJECT_TEXTS);
  }

  function isManageButton(el) {
    var text = elementText(el);
    if (!text || text.length > 80) return false;
    if (containsAny(text, ACCEPT_WORDS)) return false;
    if (containsAny(text, REJECT_TEXTS)) return false;
    return containsAny(text, MANAGE_TEXTS);
  }

  var CONSENT_CONTAINERS = [
    '#onetrust-banner-sdk', '#onetrust-consent-sdk', '#onetrust-pc-sdk',
    '#CybotCookiebotDialog', '#CybotCookiebotDialogBody',
    '#didomi-host', '.didomi-popup-container', '#didomi-notice',
    '.qc-cmp2-container', '.qc-cmp2-ui', '#qcCmpButtons',
    '#truste-consent-track', '.truste_overlay', '.truste_box_overlay',
    '#iubenda-cs-banner', '.iubenda-cs-container',
    '#usercentrics-root', '#uc-banner-modal',
    '[id^="sp_message_container"]', '.sp_message_container',
    '.fc-consent-root', '.fc-dialog-container', '.fc-message-root',
    '#cookieyes-banner', '.cky-consent-container',
    '.osano-cm-window', '#osano-cm-dialog',
    '.cc-window', '#cookie-law-info-bar', '#cookie-notice',
    '#gdpr-cookie-message', '.gdpr-consent-banner'
  ];

  var KNOWN_REJECT_SELECTORS = [
    '#onetrust-reject-all-handler',
    '.ot-pc-refuse-all-handler',
    '#CybotCookiebotDialogBodyButtonDecline',
    '#CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll',
    '#CybotCookiebotDialogBodyLevelButtonDecline',
    '#didomi-notice-disagree-button',
    '.didomi-continue-without-agreeing',
    '.iubenda-cs-reject-btn',
    '.fc-cta-do-not-consent',
    '.cky-btn-reject',
    '.osano-cm-denyAll'
  ];

  var CLICKABLE = 'button, a, [role="button"], input[type="button"], input[type="submit"]';

  function isVisible(el) {
    try {
      if (!el || !el.isConnected) return false;
      var style = window.getComputedStyle(el);
      if (!style || style.display === 'none' || style.visibility === 'hidden') return false;
      var rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    } catch (e) { return false; }
  }

  function safeClick(el) {
    try { el.click(); return true; } catch (e) { return false; }
  }

  function hideElement(el) {
    try {
      el.style.setProperty('display', 'none', 'important');
      el.setAttribute('aria-hidden', 'true');
    } catch (e) { /* ignorato */ }
  }

  // Ripristina scroll/posizione se banner o overlay li avevano bloccati.
  function restoreScroll() {
    try {
      [document.documentElement, document.body].forEach(function (node) {
        if (!node) return;
        if (node.style.overflow === 'hidden') node.style.overflow = '';
        if (node.style.position === 'fixed' && node === document.body) {
          node.style.position = '';
          node.style.top = '';
        }
      });
      if (document.body) {
        document.body.classList.remove(
          'modal-open', 'no-scroll', 'noscroll', 'overflow-hidden',
          'didomi-popup-open', 'sp-message-open', 'qc-cmp2-open');
      }
    } catch (e) { /* ignorato */ }
  }

  var containerState = (typeof WeakMap === 'function') ? new WeakMap() : null;

  function stateFor(el) {
    if (!containerState) return { firstSeen: 0, manageClicked: true, counted: false };
    var s = containerState.get(el);
    if (!s) {
      s = { firstSeen: Date.now(), manageClicked: false, counted: false };
      containerState.set(el, s);
    }
    return s;
  }

  function findRejectInside(root) {
    try {
      var candidates = root.querySelectorAll(CLICKABLE);
      for (var i = 0; i < candidates.length; i++) {
        if (isRejectButton(candidates[i])) return candidates[i];
      }
      var all = root.querySelectorAll('*');
      for (var j = 0; j < all.length; j++) {
        if (all[j].shadowRoot) {
          var inner = findRejectInside(all[j].shadowRoot);
          if (inner) return inner;
        }
      }
    } catch (e) { /* ignorato */ }
    return null;
  }

  function findManageInside(root) {
    try {
      var candidates = root.querySelectorAll(CLICKABLE);
      for (var i = 0; i < candidates.length; i++) {
        if (isManageButton(candidates[i])) return candidates[i];
      }
    } catch (e) { /* ignorato */ }
    return null;
  }

  function handleConsentContainer(container) {
    try {
      var state = stateFor(container);
      var reject = findRejectInside(container);
      if (reject && safeClick(reject)) {
        if (!state.counted) { state.counted = true; report('consent', 1); }
        setTimeout(function () {
          try {
            if (isVisible(container)) { hideElement(container); restoreScroll(); }
          } catch (e) {}
        }, 600);
        return true;
      }
      if (!state.manageClicked) {
        var manage = findManageInside(container);
        if (manage && safeClick(manage)) {
          state.manageClicked = true;
          setTimeout(function () { scan(true); }, 350);
          return false;
        }
        state.manageClicked = true;
      }
      if (Date.now() - state.firstSeen < 500) return false;
      hideElement(container);
      restoreScroll();
      if (!state.counted) { state.counted = true; report('consent', 1); }
      return true;
    } catch (e) { return false; }
  }

  function findGenericConsentContainers() {
    var found = [];
    try {
      var nodes = document.querySelectorAll(
        '[id*="cookie" i], [class*="cookie" i], ' +
        '[id*="consent" i], [class*="consent" i], ' +
        '[id*="gdpr" i], [class*="gdpr" i]');
      for (var i = 0; i < nodes.length && found.length < 10; i++) {
        var el = nodes[i];
        try {
          if (!isVisible(el)) continue;
          var nested = false;
          for (var k = 0; k < found.length; k++) {
            if (found[k].contains(el) || el.contains(found[k])) { nested = true; break; }
          }
          if (nested) continue;
          var text = normalizeText(el.innerText || el.textContent || '');
          var looksLikeBanner =
            text.indexOf('cookie') !== -1 ||
            text.indexOf('consenso') !== -1 ||
            text.indexOf('consent') !== -1 ||
            text.indexOf('privacy') !== -1;
          if (!looksLikeBanner) continue;
          var style = window.getComputedStyle(el);
          var rect = el.getBoundingClientRect();
          var bannerPosition = style.position === 'fixed' || style.position === 'sticky';
          var bannerSize = rect.height <= window.innerHeight * 0.85;
          if (!bannerPosition && !bannerSize) continue;
          if (el === document.body || el === document.documentElement) continue;
          if (rect.width >= window.innerWidth * 0.98 &&
              rect.height >= window.innerHeight * 0.98) continue;
          found.push(el);
        } catch (e) { /* singolo nodo ignorato */ }
      }
    } catch (e) { /* ignorato */ }
    return found;
  }

  var clickedKnownReject = (typeof WeakSet === 'function') ? new WeakSet() : null;

  function scanConsent() {
    try {
      for (var s = 0; s < KNOWN_REJECT_SELECTORS.length; s++) {
        try {
          var known = document.querySelectorAll(KNOWN_REJECT_SELECTORS[s]);
          for (var i = 0; i < known.length; i++) {
            var text = elementText(known[i]);
            if (text && containsAny(text, ACCEPT_WORDS) &&
                !containsAny(text, STRONG_REJECT)) continue;
            if (clickedKnownReject && clickedKnownReject.has(known[i])) continue;
            if (isVisible(known[i]) && safeClick(known[i])) {
              if (clickedKnownReject) clickedKnownReject.add(known[i]);
              report('consent', 1);
            }
          }
        } catch (e) { /* selettore singolo ignorato */ }
      }

      var containers = [];
      for (var c = 0; c < CONSENT_CONTAINERS.length; c++) {
        try {
          var matches = document.querySelectorAll(CONSENT_CONTAINERS[c]);
          for (var m = 0; m < matches.length; m++) {
            if (containers.indexOf(matches[m]) === -1) containers.push(matches[m]);
          }
        } catch (e) { /* selettore singolo ignorato */ }
      }
      findGenericConsentContainers().forEach(function (el) {
        if (containers.indexOf(el) === -1) containers.push(el);
      });

      containers.forEach(function (container) {
        try {
          if (isVisible(container)) handleConsentContainer(container);
        } catch (e) { /* ignorato */ }
      });
    } catch (e) { /* ignorato */ }
  }

  // Un elemento di consenso non è mai un candidato ads: lo gestisce
  // scanConsent (rifiuto vero, mai rimozione cieca del banner).
  var CONSENT_TOKENS = {};
  ('cookie consent consenso gdpr onetrust cookiebot didomi iubenda ' +
   'usercentrics quantcast trustarc sourcepoint osano cookieyes')
    .split(' ').forEach(function (t) { CONSENT_TOKENS[t] = true; });

  function looksLikeConsent(el, tokens) {
    try {
      for (var t in CONSENT_TOKENS) {
        if (tokens[t]) return true;
      }
      // Funding Choices: fc-consent-root & simili.
      if (tokens.fc && (tokens.consent || tokens.dialog || tokens.message)) return true;
    } catch (e) { /* ignorato */ }
    return false;
  }

  /* ------------------------------------------------------------------ */
  /* Pulizia pubblicitaria: riconoscimento                               */
  /* ------------------------------------------------------------------ */

  // Reti/vendor: token in id/class/data-* o host dell'iframe.
  var VENDOR_TOKENS = {};
  ('adsbygoogle adsense adwords doubleclick googlesyndication ' +
   'googleadservices taboola outbrain criteo adnxs pubmatic openx teads ' +
   'mgid revcontent adroll propellerads popads exoclick smartadserver ' +
   'rubicon sharethrough triplelift gumgum nativo zemanta adform ' +
   'sovrn indexexchange casalemedia prebid medianet ezoic mediavine ' +
   'raptive adthrive cafemedia freestar playwire venatus nitropay ' +
   'snigel snigelweb ezstandalone ezojs monumetric publift shemedia ' +
   'adpushup setupad monetizemore aditude primis cpmstar ' +
   'adunitwrapper amzn adngin ezodn btloader blockthrough ' +
   'longitudeads intergient kargo insticator richaudience conversant')
  // Nota: niente token "longitude"/"epsilon"/"rich"/"audience" da
  // soli (coordinate/mappa, lettera matematica, parole comuni):
  // solo i nomi vendor composti inequivocabili qui sopra.
    .split(' ').forEach(function (t) { VENDOR_TOKENS[t] = true; });

  var VENDOR_HOSTS = [
    'doubleclick.net', 'googlesyndication.com', 'googleadservices.com',
    'amazon-adsystem.com', 'taboola.com', 'outbrain.com', 'criteo.com',
    'criteo.net', 'adnxs.com', 'pubmatic.com', 'openx.net', 'teads.tv',
    'mgid.com', 'revcontent.com', 'adroll.com', 'media.net',
    'propellerads.com', 'popads.net', 'exoclick.com',
    'smartadserver.com', 'rubiconproject.com', 'sharethrough.com',
    'triplelift.com', 'gumgum.com', 'adform.net', 'sovrn.com',
    'indexww.com', 'casalemedia.com', 'zemanta.com', 'nativo.com',
    'adsrvr.org', 'moatads.com', 'amazon-adsystem.com',
    // Piattaforme ads gestite (stessi domini bloccati in Protection.cs):
    // iframe/link/img da questi host sono creatività, mai contenuto.
    'raptive.com', 'adthrive.com', 'cafemedia.com', 'mediavine.com',
    'grow.me', 'ezoic.com', 'ezoic.net', 'ezojs.com',
    'gatekeeperconsent.com', 'freestar.com', 'pub.network',
    'playwire.com', 'venatus.com', 'nitropay.com', 'snigel.com',
    'snigelweb.com', 'monumetric.com', 'publift.com', 'shemedia.com',
    'adpushup.com', 'setupad.com', 'monetizemore.com', 'aditude.com',
    'primis.tech', 'cpmstar.com',
    // Rilevati sui 23 giochi (v3.4.0): Ezoic, Freestar/Blockthrough,
    // Longitude Ads + SSP Nerdle, Playwire, Amazon APS (solo host
    // aps, mai amazon.com). Rich Audience = richaudience.com.
    'ezodn.com', 'btloader.com', 'blockthrough.com',
    'longitudeads.com', 'intergient.com', 'aps.amazon.com',
    'kargo.com', 'insticator.com',
    'richaudience.com', 'conversantmedia.com', 'epsilon.com'
  ];

  // Token di gioco: se l'elemento li dichiara, non è un ad (salvo vendor
  // inequivocabile, es. un widget Taboola dentro la pagina del gioco).
  var GAME_TOKENS = {};
  ('game gameplay quiz question questions answer answers score scoreboard ' +
   'keyboard board puzzle timer streak daily level levels play player ' +
   'playing guess guessing wordle nerdle flagle spotle timdle rankdle ' +
   'quordle dialed crononews totoquiz jetlagged parolachiave ' +
   'lafrasefortunata angle highguessr timeguessr foodguessr magnitudle ' +
   'canvas stage arena round rounds lives hearts coins points classifica ' +
   'punteggio domanda risposte risposta serie livello livelli indovina ' +
   'gioca gioco tastiera griglia caselle lettere')
    .split(' ').forEach(function (t) { GAME_TOKENS[t] = true; });

  var GAME_WORDS = [
    'gioca', 'gioco', 'play now', 'punteggio', 'score', 'domanda',
    'question', 'risposta', 'answer', 'livello', 'level', 'indovina',
    'guess', 'serie daily', 'streak', 'classifica', 'leaderboard del gioco'
  ];

  // Secondi elementi delle coppie forti ad/ads/advert + X.
  var AD_COMBO_SECONDS = [
    'banner', 'container', 'wrapper', 'slot', 'placeholder', 'unit',
    'leaderboard', 'mpu', 'skyscraper', 'sticky', 'anchor',
    'interstitial', 'box', 'frame', 'zone', 'area', 'block', 'section',
    'sidebar', 'header', 'footer', 'top', 'bottom', 'left', 'right',
    'center', 'centre', 'infeed', 'feed', 'native', 'promo', 'sponsor',
    'sponsored', 'creative', 'network', 'server', 'manager', 'exchange',
    'placement', 'position', 'space', 'holder', 'module', 'widget',
    'panel', 'rail', 'column', 'label', 'overlay', 'popup', 'floating',
    'fixed', 'content', 'div', 'element', 'item', 'list', 'grid', 'row',
    'menu', 'card', 'tile', 'bottomrail'
  ];

  // Dimensioni banner standard (larghezza x altezza).
  var AD_SIZES = [
    [728, 90], [970, 90], [970, 250], [970, 66], [930, 180],
    [300, 250], [336, 280], [300, 600], [300, 1050], [160, 600],
    [120, 600], [120, 240], [468, 60], [468, 120], [234, 60],
    [250, 250], [200, 200], [180, 150], [125, 125], [240, 400],
    [320, 50], [320, 100], [300, 50], [300, 100], [320, 480],
    [480, 320], [768, 1024], [1024, 768], [580, 400], [728, 280],
    // Misure usate dalle piattaforme gestite (layout Raptive/AdThrive).
    [300, 300], [300, 420], [728, 250], [320, 300], [300, 390]
  ];

  var HARD_TAGS = {};
  ('HTML BODY HEAD MAIN FORM CANVAS INPUT BUTTON SELECT TEXTAREA VIDEO ' +
   'AUDIO SVG SCRIPT STYLE LINK META TITLE NOSCRIPT TEMPLATE IFRAME')
    .split(' ').forEach(function (t) { HARD_TAGS[t] = true; });
  // IFRAME è speciale: candidato solo con regole sue (classifyIframe).

  var AD_LABEL_TEXTS = [
    'advertisement', 'advertisements', 'pubblicita', 'annuncio pubblicitario',
    'annunci pubblicitari', 'sponsored', 'sponsored content',
    'contenuto sponsorizzato', 'contenuti sponsorizzati', 'ad', 'ads',
    'advertising', 'promo', 'sponsor', 'chiudi', 'close', 'skip ad',
    'salta annuncio', 'ad choices', 'perche questo annuncio',
    'why this ad', 'x', '×'
  ];

  var ANTI_ADBLOCK_PHRASES = [
    'adblock', 'ad blocker', 'ad-blocker', 'blocco annunci',
    'blocca le pubblicita', 'blocca la pubblicita', 'disattiva il blocco',
    'disable your ad', 'turn off your ad', 'whitelist', 'lista bianca',
    'aggiungi alle eccezioni', 'adblocker detected', 'ad blocker detected',
    'rilevato adblock', 'rilevato un adblock'
  ];

  function tagOf(el) {
    return (el && el.tagName) ? String(el.tagName).toUpperCase() : '';
  }

  function computed(el) {
    try { return window.getComputedStyle(el); } catch (e) { return null; }
  }

  function rectOf(el) {
    try { return el.getBoundingClientRect(); }
    catch (e) { return { width: 0, height: 0, top: 0, bottom: 0, left: 0, right: 0 }; }
  }

  function px(value) {
    var n = parseFloat(value);
    return isFinite(n) ? n : 0;
  }

  // Dimensioni dichiarate (attributi/inline) o misurate.
  function elementSize(el) {
    var w = 0, h = 0;
    try {
      w = px(el.getAttribute && el.getAttribute('width'));
      h = px(el.getAttribute && el.getAttribute('height'));
      if (el.style) {
        if (!w) w = px(el.style.width);
        if (!h) h = px(el.style.height);
      }
      if (!w || !h) {
        var r = rectOf(el);
        if (!w) w = r.width;
        if (!h) h = r.height;
      }
    } catch (e) { /* dimensioni ignote */ }
    return { width: w, height: h };
  }

  function isStandardAdSize(size) {
    if (!size.width || !size.height) return false;
    for (var i = 0; i < AD_SIZES.length; i++) {
      if (Math.abs(size.width - AD_SIZES[i][0]) <= 4 &&
          Math.abs(size.height - AD_SIZES[i][1]) <= 4) return true;
    }
    return false;
  }

  function reservedHeight(el) {
    var h = 0;
    try {
      if (el.style) {
        h = Math.max(h, px(el.style.minHeight), px(el.style.height));
      }
      var style = computed(el);
      if (style) h = Math.max(h, px(style.minHeight));
    } catch (e) { /* ignorato */ }
    return h;
  }

  function hasReservedSpace(el) {
    try {
      var style = computed(el);
      if (!style) return false;
      return px(style.minHeight) >= 40 ||
        px(style.marginTop) >= 8 || px(style.marginBottom) >= 8 ||
        px(style.paddingTop) >= 8 || px(style.paddingBottom) >= 8 ||
        (style.backgroundColor && style.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
         style.backgroundColor !== 'transparent');
    } catch (e) { return false; }
  }

  // Testo "significativo": tolte etichette ads/chiudi/vendor, resta
  // qualcosa che sembra contenuto vero?
  function meaningfulText(el) {
    var text = normalizeText(el.textContent || '');
    if (!text) return '';
    AD_LABEL_TEXTS.forEach(function (label) {
      text = text.split(label).join(' ');
    });
    ['taboola', 'outbrain', 'criteo', 'google', 'adsense', 'raptive',
     'adthrive', 'cafemedia', 'mediavine', 'ezoic', 'freestar',
     'playwire', 'venatus', 'nitropay', 'snigel', 'adngin', 'ezodn',
     'btloader', 'blockthrough', 'longitudeads', 'intergient',
     'kargo', 'insticator', 'richaudience', 'conversant']
    .forEach(function (v) {
      text = text.split(v).join(' ');
    });
    return text.replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function hasGameWords(text) {
    if (!text) return false;
    var padded = ' ' + text + ' ';
    for (var i = 0; i < GAME_WORDS.length; i++) {
      if (padded.indexOf(' ' + GAME_WORDS[i] + ' ') !== -1 ||
          text.indexOf(GAME_WORDS[i]) !== -1) return true;
    }
    return false;
  }

  function isAdLabelElement(el) {
    var text = normalizeText(el.textContent || '');
    if (!text || text.length > 40) return false;
    return AD_LABEL_TEXTS.indexOf(text) !== -1;
  }

  function isCloseControl(el) {
    var text = elementText(el);
    if (!text) return true; // icona senza testo dentro un ad
    return text.length <= 24 && containsAny(text, [
      'close', 'chiudi', 'skip', 'salta', 'x', '×', 'dismiss', 'no thanks',
      'ad choices', 'privacy', 'cookie'
    ]);
  }

  // Iframe di contenuto vero (video/mappa/widget del gioco): protegge
  // sempre il contenitore, anche se il contenitore dichiara ads.
  function isEmbedContentIframe(el) {
    try {
      var src = String((el.getAttribute && el.getAttribute('src')) || '')
        .toLowerCase();
      if (/(youtube|vimeo|spotify|twitch|openstreetmap|google\.com\/maps|maps\.google)/.test(src)) {
        return true;
      }
      if (el.hasAttribute && (el.hasAttribute('allowfullscreen') ||
          el.hasAttribute('allowFullScreen'))) return true;
      var titleText = normalizeText(
        (el.getAttribute && el.getAttribute('title')) || '');
      if (hasGameWords(titleText)) return true;
      if (hasGameToken(tokenSet(tokenGroups(el)))) return true;
    } catch (e) { return true; } // nel dubbio, contenuto
    return false;
  }

  // Iframe creativo vuoto: è il frame che GPT/Raptive crea nello slot
  // e che resta bianco quando la domanda è bloccata a rete
  // (src about:blank/vuoto, o misura banner standard senza titolo).
  // Prima proteggeva lo slot vendor dalla rimozione: era uno dei
  // motivi dei riquadri monocolore residui in Flagle.
  function isEmptyCreativeIframe(el) {
    try {
      if (isEmbedContentIframe(el)) return false;
      var src = String((el.getAttribute && el.getAttribute('src')) || '');
      var srcLower = src.toLowerCase();
      if (!src || srcLower.indexOf('about:blank') === 0) return true;
      var titleText = normalizeText(
        (el.getAttribute && el.getAttribute('title')) || '');
      if (!titleText && isStandardAdSize(elementSize(el))) return true;
    } catch (e) { /* ignorato */ }
    return false;
  }

  // Contenuto che vieta la rimozione del contenitore.
  // level: 'vendor'|'strong'|'medium'|'antiadblock'|'overlay'
  function hasProtectedContent(el, level) {
    try {
      var meaningfulInteractive = false;
      var nodes = el.querySelectorAll ? el.querySelectorAll('*') : [];
      var limit = Math.min(nodes.length, 400);
      for (var i = 0; i < limit; i++) {
        var node = nodes[i];
        var tag = tagOf(node);
        if (tag === 'CANVAS' || tag === 'INPUT' || tag === 'SELECT' ||
            tag === 'TEXTAREA' || tag === 'FORM') {
          return true; // mai, in nessun caso
        }
        if (tag === 'VIDEO' || tag === 'AUDIO') {
          // Dentro un contenitore vendor/overlay inequivocabile è il
          // player pubblicitario (playlist/outstream flottante
          // Raptive/Mediavine), non un video del gioco: non protegge.
          // Video di gioco (token/titolo di gioco) o in contenitori
          // solo "strong/medium" (es. .sponsored) resta protetto.
          var mediaTitle = normalizeText(
            (node.getAttribute && node.getAttribute('title')) || '');
          var mediaGame = hasGameWords(mediaTitle) ||
            hasGameToken(tokenSet(tokenGroups(node)));
          if (mediaGame || (level !== 'vendor' && level !== 'overlay')) {
            return true;
          }
          continue;
        }
        if (node.isContentEditable) return true;
        var role = node.getAttribute && node.getAttribute('role');
        if (role === 'textbox' || role === 'slider' || role === 'spinbutton') return true;
        if (tag === 'IFRAME') {
          if (classifyIframe(node, true)) continue; // iframe ads noto
          if (isEmbedContentIframe(node)) return true; // contenuto vero
          // Frame creativo vuoto dentro un contenitore ads: è la
          // creatività (o il suo residuo bianco), non contenuto gioco.
          // Dentro vendor/overlay inequivocabili anche un frame
          // generico non-embed è la creatività servita dalla rete.
          if (isEmptyCreativeIframe(node)) continue;
          if (level === 'vendor' || level === 'overlay') continue;
          return true; // iframe non-ad: contenuto
        }
        if (tag === 'BUTTON' || tag === 'A' || role === 'button') {
          var text = elementText(node);
          if (hasGameWords(text)) return true;
          if (text.length >= 2 && !isCloseControl(node)) {
            meaningfulInteractive = true;
          }
          if (level === 'medium' && text.length >= 2 && !isCloseControl(node)) {
            return true;
          }
          // vendor/strong/overlay/anti-adblock: CTA e chiudi sono dell'ad
        }
        if (tag === 'IMG' && level === 'medium') {
          var alt = normalizeText(node.getAttribute && node.getAttribute('alt'));
          if (alt.length >= 12) return true;
        }
      }
      var text = meaningfulText(el);
      if (level === 'medium' && text.length > 30) return true;
      // Contenitore con molto testo vero o molti controlli con testo:
      // è contenuto del sito/gioco (es. landing Rankdle), non uno slot,
      // anche se il nome contiene token ads deboli/forti.
      if ((level === 'medium' || level === 'strong') &&
          text.length > 200) return true;
      if ((level === 'strong' || level === 'overlay') &&
          hasGameWords(text) &&
          (text.length > 30 || meaningfulInteractive)) return true;
    } catch (e) { return true; } // nel dubbio, non toccare
    return false;
  }

  function hasGameToken(tokens) {
    for (var t in GAME_TOKENS) {
      if (tokens[t]) return true;
    }
    return false;
  }

  function dataAttrSignal(el) {
    // Ritorna 'vendor' | 'strong' | null dai nomi data-*.
    // Attenzione: data-address/data-admin/data-advanced NON sono ads.
    try {
      if (!el.attributes) return null;
      for (var i = 0; i < el.attributes.length; i++) {
        var name = el.attributes[i].name.toLowerCase();
        if (name === 'data-ad-client' || name === 'data-ad-slot' ||
            name === 'data-adunit' || name === 'data-ad-unit' ||
            name === 'data-google-query-id' || name === 'data-ad-status' ||
            name === 'data-ad-format' || name === 'data-adtest' ||
            // Piattaforme gestite: data-adthrive-*, data-raptive-*,
            // data-mediavine-*, data-ezoic-*, ecc. (il nome stesso
            // dichiara lo slot; data-adthrive non è "data-ad-*").
            name.indexOf('data-adthrive') === 0 ||
            name.indexOf('data-raptive') === 0 ||
            name.indexOf('data-cafemedia') === 0 ||
            name.indexOf('data-mediavine') === 0 ||
            name.indexOf('data-ezoic') === 0 ||
            name.indexOf('data-ezstandalone') === 0 ||
            name.indexOf('data-freestar') === 0 ||
            name.indexOf('data-playwire') === 0 ||
            name.indexOf('data-venatus') === 0 ||
            name.indexOf('data-nitropay') === 0 ||
            name.indexOf('data-snigel') === 0 ||
            name.indexOf('data-monumetric') === 0 ||
            name.indexOf('data-publift') === 0 ||
            name.indexOf('data-adpushup') === 0 ||
            name.indexOf('data-setupad') === 0 ||
            name.indexOf('data-monetizemore') === 0 ||
            name.indexOf('data-aditude') === 0 ||
            name.indexOf('data-primis') === 0 ||
            name.indexOf('data-adngin') === 0 ||
            name.indexOf('data-ezodn') === 0 ||
            name.indexOf('data-btloader') === 0 ||
            name.indexOf('data-blockthrough') === 0 ||
            name.indexOf('data-longitudeads') === 0 ||
            name.indexOf('data-intergient') === 0 ||
            name.indexOf('data-kargo') === 0 ||
            name.indexOf('data-insticator') === 0 ||
            name.indexOf('data-richaudience') === 0 ||
            name.indexOf('data-conversant') === 0) {
          return 'vendor';
        }
        if (name === 'data-ad' || name.indexOf('data-ad-') === 0 ||
            name === 'data-ads' || name.indexOf('data-ads-') === 0 ||
            name.indexOf('data-advert') === 0 ||
            name.indexOf('data-taboola') === 0 ||
            name.indexOf('data-outbrain') === 0 ||
            name.indexOf('data-criteo') === 0 ||
            name === 'data-adslot' || name === 'data-adplacement' ||
            name === 'data-ad-placement') {
          return 'strong';
        }
      }
    } catch (e) { /* ignorato */ }
    return null;
  }

  function ariaAdSignal(el) {
    try {
      var aria = normalizeText(el.getAttribute && el.getAttribute('aria-label'));
      if (!aria) return false;
      return aria === 'ad' || aria === 'ads' ||
        aria.indexOf('advertisement') !== -1 ||
        aria.indexOf('advertising') !== -1 ||
        aria.indexOf('pubblicita') !== -1 ||
        aria.indexOf('annuncio pubblicitario') !== -1 ||
        aria.indexOf('sponsored content') !== -1 ||
        aria.indexOf('contenuto sponsorizzato') !== -1;
    } catch (e) { return false; }
  }

  function hostOf(url) {
    try {
      var a = document.createElement('a');
      a.href = url;
      return String(a.hostname || '').toLowerCase();
    } catch (e) { return ''; }
  }

  function isVendorHost(host) {
    if (!host) return false;
    for (var i = 0; i < VENDOR_HOSTS.length; i++) {
      if (host === VENDOR_HOSTS[i] ||
          host.slice(-(VENDOR_HOSTS[i].length + 1)) === '.' + VENDOR_HOSTS[i]) {
        return true;
      }
    }
    return false;
  }

  // Classificazione iframe. quick=true: solo segnali inequivocabili
  // (usata per decidere se un iframe dentro un contenitore è contenuto).
  function classifyIframe(el, quick) {
    try {
      var groups = tokenGroups(el);
      var tokens = tokenSet(groups);
      if (looksLikeConsent(el, tokens)) return null;

      var src = (el.getAttribute && (el.getAttribute('src') || '')) || '';
      var srcdoc = (el.getAttribute && (el.getAttribute('srcdoc') || '')) || '';
      var host = src ? hostOf(src) : '';
      var srcLower = src.toLowerCase();

      if (isVendorHost(host)) return { level: 'vendor', reason: 'iframe-vendor' };
      if ((host === 'www.google.com' || host === 'google.com' ||
           host.slice(-11) === '.google.com') &&
          (srcLower.indexOf('/pagead') !== -1 ||
           srcLower.indexOf('/aclk') !== -1 ||
           srcLower.indexOf('/ads/') !== -1 ||
           srcLower.indexOf('/adservice') !== -1)) {
        return { level: 'vendor', reason: 'iframe-google-ads' };
      }
      if (srcdoc && (srcdoc.indexOf('adsbygoogle') !== -1 ||
                     srcdoc.indexOf('doubleclick') !== -1 ||
                     srcdoc.indexOf('googlesyndication') !== -1)) {
        return { level: 'vendor', reason: 'iframe-srcdoc-ads' };
      }
      for (var v in VENDOR_TOKENS) {
        if (tokens[v]) return { level: 'vendor', reason: 'iframe-vendor-token' };
      }
      if (hasPair(groups, 'google', 'ads') ||
          hasPair(groups, 'div', 'gpt') ||
          hasPair(groups, 'gpt', 'ad') ||
          hasPair(groups, 'amazon', 'ads') ||
          hasPair(groups, 'auto', 'placed')) {
        return { level: 'vendor', reason: 'iframe-google-frame' };
      }
      var dataSignal = dataAttrSignal(el);
      if (dataSignal) return { level: dataSignal, reason: 'iframe-data-ad' };
      if (ariaAdSignal(el)) return { level: 'strong', reason: 'iframe-aria' };

      // Segnali di contenuto/gioco: mai rimuovere.
      var titleText = normalizeText(
        (el.getAttribute && el.getAttribute('title')) || '');
      if (hasGameWords(titleText) || hasGameToken(tokens)) return null;
      if (el.hasAttribute && (el.hasAttribute('allowfullscreen') ||
          el.hasAttribute('allowFullScreen'))) return null;
      if (/(youtube|vimeo|spotify|twitch|openstreetmap|google\.com\/maps|maps\.google)/.test(srcLower)) {
        return null;
      }

      // Creatività servita dal sito stesso sotto /ads/ (es.
      // GuessTheHouse menu-ad): percorso inequivocabile, anche in
      // quick (titolo/token di gioco già esclusi sopra).
      if (/\/(ads?|advertising|adserver|pagead)\//.test(srcLower)) {
        return { level: 'strong', reason: 'iframe-ad-path' };
      }
      var adCombo = hasAnyPair(groups, ['ad', 'ads', 'advert', 'advertising'],
                                AD_COMBO_SECONDS) ||
        tokens.ad || tokens.ads || tokens.advertisement ||
        tokens.advertising || tokens.sponsored || tokens.mpu ||
        tokens.skyscraper;
      if (adCombo) return { level: 'strong', reason: 'iframe-ad-token' };
      if (quick) return null;

      // Dimensioni banner standard: solo con segnali coerenti.
      var size = elementSize(el);
      if (!isStandardAdSize(size)) return null;

      var signals = 0;
      var weakTokens = ['banner', 'slot', 'wrapper', 'placeholder',
        'frame', 'container', 'promo', 'sponsor', 'zone', 'unit',
        'leaderboard', 'sticky', 'anchor', 'interstitial', 'creative'];
      for (var w = 0; w < weakTokens.length; w++) {
        if (tokens[weakTokens[w]]) { signals += 2; break; }
      }
      // Antenati con token ads deboli/forti o vendor gestito
      // (slot Raptive/Mediavine/Ezoic che contiene il frame creativo).
      var ancestor = el.parentElement;
      var depth = 0;
      while (ancestor && depth < 4) {
        var aTokens = tokenSet(tokenGroups(ancestor));
        var vendorAncestor = false;
        for (var av in VENDOR_TOKENS) {
          if (aTokens[av]) { vendorAncestor = true; break; }
        }
        if (vendorAncestor || aTokens.ad || aTokens.ads ||
            aTokens.banner || aTokens.placeholder || aTokens.slot ||
            aTokens.sponsored || aTokens.promo || aTokens.sticky ||
            aTokens.anchor || aTokens.adhesion || aTokens.outstream) {
          signals += 2;
          break;
        }
        ancestor = ancestor.parentElement;
        depth++;
      }
      var emptySrc = !src || src === 'about:blank' ||
        srcLower.indexOf('about:blank') === 0;
      if (emptySrc) signals += 1;
      var hostLabels = host ? host.split('.') : [];
      if (hostLabels[0] === 'ad' || hostLabels[0] === 'ads' ||
          hostLabels[0] === 'adserver' || hostLabels[0] === 'adservice') {
        signals += 2;
      }
      if (/\/(ads?|banner|adserver|pagead|advertising)\//.test(srcLower)) {
        signals += 2;
      }
      var style = computed(el);
      if (style && (style.position === 'fixed' || style.position === 'sticky')) {
        var r = rectOf(el);
        if (r.top <= 4 || Math.abs(window.innerHeight - r.bottom) <= 4) {
          signals += 2; // anchor/sticky ai bordi
        }
      }
      if (el.getAttribute && el.getAttribute('scrolling') === 'no') signals += 1;
      if (el.getAttribute && el.getAttribute('frameborder') === '0') signals += 1;
      // Etichetta "Advertisement" come fratello.
      try {
        var parent = el.parentElement;
        if (parent) {
          for (var s = 0; s < parent.children.length; s++) {
            if (parent.children[s] !== el &&
                isAdLabelElement(parent.children[s])) {
              signals += 2;
              break;
            }
          }
        }
      } catch (e) { /* ignorato */ }

      // Cross-origin senza titolo, dimensioni banner, niente segnali
      // gioco: coerente con un iframe pubblicitario anche da solo,
      // ma chiediamo almeno un segnale in più oltre alla dimensione.
      var crossOrigin = host && host !== String(location.hostname || '').toLowerCase();
      if (crossOrigin && !titleText) signals += 1;

      if (signals >= 2) return { level: 'medium', reason: 'iframe-size-signals' };
      return null;
    } catch (e) { return null; }
  }

  function isEmptyish(el) {
    // Vuoto o solo etichette ads/chiudi/spaziatori/creative.
    try {
      if (meaningfulText(el).length > 0) return false;
      var nodes = el.querySelectorAll ? el.querySelectorAll('*') : [];
      for (var i = 0; i < nodes.length && i < 200; i++) {
        var tag = tagOf(nodes[i]);
        if (tag === 'CANVAS' || tag === 'INPUT' || tag === 'SELECT' ||
            tag === 'TEXTAREA' || tag === 'VIDEO' || tag === 'AUDIO' ||
            tag === 'FORM') return false;
        if (tag === 'IFRAME' && !classifyIframe(nodes[i], true) &&
            !isEmptyCreativeIframe(nodes[i])) return false;
        if ((tag === 'BUTTON' || tag === 'A') && !isCloseControl(nodes[i])) {
          return false;
        }
        if (tag === 'IMG') {
          var alt = normalizeText(nodes[i].getAttribute && nodes[i].getAttribute('alt'));
          if (alt.length >= 12) return false;
        }
      }
      return true;
    } catch (e) { return false; }
  }

  function insideGameArea(el) {
    var node = el.parentElement;
    var depth = 0;
    while (node && depth < 6) {
      if (tagOf(node) === 'MAIN') return true;
      if (hasGameToken(tokenSet(tokenGroups(node)))) return true;
      node = node.parentElement;
      depth++;
    }
    return false;
  }

  function descendantAdSignal(el) {
    // ins/iframe pubblicitario, discendente vendor gestito o etichetta
    // ads dentro (per overlay/sticky generici che li contengono).
    try {
      var nodes = el.querySelectorAll('ins, iframe');
      for (var i = 0; i < nodes.length && i < 20; i++) {
        var node = nodes[i];
        if (tagOf(node) === 'INS') {
          var t = tokenSet(tokenGroups(node));
          if (t.adsbygoogle || dataAttrSignal(node)) return true;
        } else if (classifyIframe(node, false) ||
                   isEmptyCreativeIframe(node)) {
          return true;
        }
      }
      var all = el.querySelectorAll('*');
      for (var j = 0; j < all.length && j < 60; j++) {
        var dt = tokenSet(tokenGroups(all[j]));
        for (var v in VENDOR_TOKENS) {
          if (dt[v]) return true;
        }
        if (dataAttrSignal(all[j])) return true;
        if (isAdLabelElement(all[j])) return true;
      }
    } catch (e) { /* ignorato */ }
    return false;
  }

  function hasMonocolorBackground(el) {
    try {
      var style = computed(el);
      return !!(style && style.backgroundColor &&
        style.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
        style.backgroundColor !== 'transparent');
    } catch (e) { return false; }
  }

  // Token che dichiarano struttura/contenuto del sito: un riquadro
  // vuoto riservato con questi nomi NON è un placeholder ads generico
  // (confini di token: "shadow"/"download"/"header" restano protetti).
  var RESERVED_EXCLUDE_TOKENS = {};
  ('header download shadow toolbar nav menu logo hero skeleton ' +
   'loading spinner modal dialog search profile avatar footer ' +
   'sidebar content article main app root page layout')
    .split(' ').forEach(function (t) { RESERVED_EXCLUDE_TOKENS[t] = true; });

  // Riquadro vuoto riservato SENZA alcun token ads: è il placeholder
  // che il sito (o la piattaforma gestita prima del blocco di rete)
  // ha riservato anti-CLS sopra/sotto/accanto al gioco, con
  // min-height e sfondo monocolore, misura banner o colonna laterale.
  // Prudenza: solo contenitori vuoti senza testo/interattivi, niente
  // token di gioco/struttura; dentro l'area gioco serve la misura
  // banner standard esatta (la board quadrata resta protetta).
  function isGenericReservedBox(el, tokens) {
    try {
      var tag = tagOf(el);
      if (tag !== 'DIV' && tag !== 'SECTION' && tag !== 'ASIDE' &&
          tag !== 'SPAN' && tag !== 'FIGURE' && tag !== 'CENTER') {
        return false;
      }
      for (var t in RESERVED_EXCLUDE_TOKENS) {
        if (tokens[t]) return false;
      }
      if (hasGameToken(tokens)) return false;
      if (meaningfulText(el).length > 0 || !isEmptyish(el)) return false;
      var rect = rectOf(el);
      if (rect.width < 160 || rect.height < 40 || rect.height > 720) {
        return false;
      }
      var bg = hasMonocolorBackground(el);
      var reserved = reservedHeight(el);
      var standard = isStandardAdSize(elementSize(el));
      var reservedBox = reserved >= 50 && bg &&
        Math.abs(rect.height - reserved) <= 28;
      var sideColumn = rect.width >= 280 && rect.width <= 380 &&
        rect.height >= 250 && bg;
      if (insideGameArea(el)) {
        var squareBoard = rect.width >= 260 && rect.width <= 360 &&
          rect.height >= 260 && rect.height <= 360;
        return standard && !squareBoard && (bg || reserved >= 40);
      }
      return standard && (bg || reserved >= 40) ||
        reservedBox || sideColumn;
    } catch (e) { return false; }
  }


  // Creatività di rete dentro: ins/iframe vendor o data-ad. Usata per
  // NON proteggere una promo house/Ko-fi che ospita un vero slot rete.
  function descendantVendorCreative(el) {
    try {
      var nodes = el.querySelectorAll ? el.querySelectorAll('ins, iframe') : [];
      for (var i = 0; i < nodes.length && i < 20; i++) {
        var node = nodes[i];
        if (tagOf(node) === 'INS') {
          var t = tokenSet(tokenGroups(node));
          if (t.adsbygoogle || dataAttrSignal(node)) return true;
        } else if (classifyIframe(node, true)) {
          return true;
        }
      }
    } catch (e) { /* ignorato */ }
    return false;
  }

  function isKofiHref(href) {
    var host = hostOf(href || '');
    return host === 'ko-fi.com' ||
      host.slice(-10) === '.ko-fi.com';
  }

  // Promo del sito / suggerimenti gioco / bottone Ko-fi: non sono
  // slot di rete e non si rimuovono, anche se la card dice
  // "sponsored"/"promo". Se dentro c'è una creatività vendor vera,
  // la protezione cade (e lo slot figlio resta comunque candidato).
  function isHouseOrKofiPromo(el, tokens) {
    try {
      var declared = tokens.kofi || (tokens.ko && tokens.fi) ||
        (tokens.house && tokens.promo) ||
        tokens.suggerimenti || tokens.suggerimento ||
        (tokens.game && (tokens.suggestion || tokens.suggestions ||
                         tokens.promo));
      var kofiLink = false;
      if (tagOf(el) === 'A' &&
          isKofiHref(el.getAttribute && el.getAttribute('href'))) {
        kofiLink = true;
      } else if (tokens.sponsored || tokens.promo || tokens.card ||
                 tokens.support || declared) {
        var links = el.querySelectorAll ? el.querySelectorAll('a') : [];
        for (var i = 0; i < links.length && i < 20; i++) {
          if (isKofiHref(links[i].getAttribute &&
              links[i].getAttribute('href'))) { kofiLink = true; break; }
        }
      }
      if (!declared && !kofiLink) {
        // Figlio di una promo house/Ko-fi/suggerimenti (es. la sua
        // etichetta "Sponsored"): protetto come il contenitore,
        // salvo creatività vendor vera nell'antenato dichiarato.
        var ancestor = el.parentElement;
        var depth = 0;
        while (ancestor && depth < 4) {
          var aTokens = tokenSet(tokenGroups(ancestor));
          if (aTokens.kofi || (aTokens.ko && aTokens.fi) ||
              (aTokens.house && aTokens.promo) ||
              aTokens.suggerimenti || aTokens.suggerimento ||
              (aTokens.game && (aTokens.suggestion ||
                                aTokens.suggestions || aTokens.promo))) {
            return !descendantVendorCreative(ancestor);
          }
          ancestor = ancestor.parentElement;
          depth++;
        }
        return false;
      }
      return !descendantVendorCreative(el);
    } catch (e) { return false; }
  }

  // Card Sponsored in griglia (Playwire e simili): riconoscibile da
  // token sponsored+card/item/tile, oppure da etichetta
  // Sponsored/Advertisement con link/creatività esterna o vendor.
  // Una carta gioco o promo house con solo link interno resta.
  function isSponsoredCard(el, tokens) {
    try {
      var cardLike = tokens.card || tokens.item || tokens.tile ||
        tokens.grid || tokens.infeed || tokens.native;
      if (!cardLike) return false;
      if (tokens.sponsored) return true;
      var label = false;
      var external = false;
      var nodes = el.querySelectorAll ? el.querySelectorAll('*') : [];
      for (var i = 0; i < nodes.length && i < 80; i++) {
        var node = nodes[i];
        if (!label && isAdLabelElement(node)) {
          var lt = normalizeText(node.textContent || '');
          if (lt === 'sponsored' || lt === 'advertisement' ||
              lt === 'pubblicita' || lt === 'sponsored content' ||
              lt === 'contenuto sponsorizzato') label = true;
        }
        var tag = tagOf(node);
        if (tag === 'A') {
          var href = String((node.getAttribute &&
            node.getAttribute('href')) || '');
          var host = hostOf(href);
          if (host && !isKofiHref(href) &&
              host !== String(location.hostname || '').toLowerCase()) {
            external = true;
          }
          if (isVendorHost(host)) external = true;
        } else if (tag === 'IMG') {
          var src = String((node.getAttribute &&
            node.getAttribute('src')) || '');
          if (isVendorHost(hostOf(src)) ||
              /\/(ads?|advertising)\//i.test(src)) external = true;
        } else if (tag === 'INS' || tag === 'IFRAME') {
          if (descendantVendorCreative(el)) external = true;
        }
        if (label && external) return true;
      }
      return label && external;
    } catch (e) { return false; }
  }

  // Classificazione generale di un elemento (non iframe).
  // Ritorna {level, reason} oppure null. La protezione contenuto è
  // verificata a parte in scanAds, prima di rimuovere.
  function classifyElement(el) {
    try {
      var tag = tagOf(el);
      if (tag === 'IFRAME') return classifyIframe(el, false);
      if (HARD_TAGS[tag]) return null;
      if (tag === 'A' || tag === 'IMG') {
        // Link/immagine ads solo con segnali forti (sotto).
      } else if (tag !== 'DIV' && tag !== 'SECTION' && tag !== 'ASIDE' &&
                 tag !== 'SPAN' && tag !== 'INS' && tag !== 'FIGURE' &&
                 tag !== 'CENTER' && tag !== 'HEADER' && tag !== 'FOOTER' &&
                 tag !== 'NAV' && tag !== 'ARTICLE' && tag !== 'LI' &&
                 tag !== 'P' && tag !== 'UL' && tag !== 'OL') {
        return null;
      }

      var groups = tokenGroups(el);
      var tokens = tokenSet(groups);
      if (looksLikeConsent(el, tokens)) return null;

      // --- Anti-adblock: solo il banner, nessun aggiramento paywall.
      // Testo letto solo per elementi piccoli: gli antenati grandi che
      // contengono il banner (e magari il gioco) non sono candidati.
      var antiAdblockToken = tokens.adblock || tokens.adblocker ||
        hasPair(groups, 'anti', 'adblock');
      var text = (antiAdblockToken ||
                  (el.children && el.children.length <= 8))
        ? normalizeText(el.textContent || '') : '';
      if ((antiAdblockToken || (text.length > 0 && text.length < 800 &&
           containsAny(text, ANTI_ADBLOCK_PHRASES))) &&
          text.length < 1200) {
        var aStyle = computed(el);
        var aRect = rectOf(el);
        var bannerLike = antiAdblockToken ||
          (aStyle && (aStyle.position === 'fixed' ||
                      aStyle.position === 'sticky')) ||
          (el.getAttribute && /dialog|alert/.test(el.getAttribute('role') || '')) ||
          (aRect.height > 0 && aRect.height <= window.innerHeight * 0.5);
        if (bannerLike && !hasGameToken(tokens)) {
          return { level: 'antiadblock', reason: 'anti-adblock' };
        }
      }

      // --- Vendor inequivocabili.
      for (var v in VENDOR_TOKENS) {
        if (tokens[v]) return { level: 'vendor', reason: 'vendor-' + v };
      }
      if (hasPair(groups, 'google', 'ads') ||
          hasPair(groups, 'div', 'gpt') ||
          hasPair(groups, 'gpt', 'ad') ||
          hasPair(groups, 'amazon', 'ads') ||
          hasPair(groups, 'google', 'vignette') ||
          (tokens.google && tokens.auto && tokens.placed) ||
          hasPair(groups, 'auto', 'placed')) {
        return { level: 'vendor', reason: 'google-ads' };
      }
      var dataSignal = dataAttrSignal(el);
      if (dataSignal === 'vendor') return { level: 'vendor', reason: 'data-ad' };
      if (tag === 'INS' && (tokens.adsbygoogle || dataSignal)) {
        return { level: 'vendor', reason: 'ins-adsbygoogle' };
      }

      // Promo house / suggerimenti gioco / Ko-fi: mai rimossi se non
      // ospitano uno slot di rete (vedi isHouseOrKofiPromo).
      if (isHouseOrKofiPromo(el, tokens)) return null;

      // Card Sponsored in griglia: forte anche se dichiara token di
      // gioco (es. game-card sponsored-card tra le carte vere); la
      // protezione contenuto in scanAds resta l'ultima parola.
      if (isSponsoredCard(el, tokens)) {
        return { level: 'strong', reason: 'sponsored-card' };
      }

      // Player playlist flottante senza nome vendor: "player" da solo
      // è token di gioco, ma sticky-playlist-player fisso in un angolo
      // con video e chiusura/ads dentro è il player pubblicitario
      // delle piattaforme gestite. Altri token di gioco lo proteggono.
      if (tokens.playlist && tokens.player &&
          (tokens.sticky || tokens.floating)) {
        var otherGameToken = false;
        for (var gt in GAME_TOKENS) {
          if (gt !== 'player' && tokens[gt]) { otherGameToken = true; break; }
        }
        if (!otherGameToken) {
          var pStyle = computed(el);
          var pRect = rectOf(el);
          var pFixedEdge = pStyle &&
            (pStyle.position === 'fixed' || pStyle.position === 'sticky') &&
            (pRect.top <= 4 ||
             Math.abs(window.innerHeight - pRect.bottom) <= 4 ||
             pRect.left <= 4 ||
             Math.abs(window.innerWidth - pRect.right) <= 4);
          var pHasVideo = !!(el.querySelector &&
            el.querySelector('video, audio'));
          var pHasClose = false;
          try {
            var pControls = el.querySelectorAll(
              'button, a, [role="button"]');
            for (var pi = 0; pi < pControls.length && pi < 20; pi++) {
              if (isCloseControl(pControls[pi])) { pHasClose = true; break; }
            }
          } catch (e) { /* ignorato */ }
          if (pFixedEdge && pHasVideo &&
              (pHasClose || descendantAdSignal(el))) {
            return { level: 'overlay', reason: 'sticky-playlist-player' };
          }
        }
      }

      // Da qui in poi, token di gioco dichiarati = non è un ad.
      if (hasGameToken(tokens)) return null;

      if (dataSignal === 'strong') return { level: 'strong', reason: 'data-ad' };
      if (ariaAdSignal(el)) return { level: 'strong', reason: 'aria-ad' };

      // --- Coppie forti e token singoli forti.
      if (hasAnyPair(groups, ['ad', 'ads', 'advert', 'advertising', 'pubblicita'],
                     AD_COMBO_SECONDS) ||
          hasPair(groups, 'sponsored', 'content') ||
          hasPair(groups, 'native', 'ad') ||
          hasPair(groups, 'native', 'ads') ||
          hasPair(groups, 'annuncio', 'pubblicitario')) {
        return { level: 'strong', reason: 'ad-combo' };
      }
      if (tokens.ad || tokens.ads || tokens.advertisement ||
          tokens.advertisements || tokens.advertising || tokens.advert ||
          tokens.adverts || tokens.pubblicita || tokens.sponsored ||
          tokens.mpu || tokens.skyscraper) {
        // "ad"/"ads" da soli: forti, ma la protezione contenuto in
        // scanAds lascia stare contenitori con gioco dentro.
        return { level: 'strong', reason: 'ad-token' };
      }
      if (tag === 'A') {
        var href = String((el.getAttribute && el.getAttribute('href')) || '');
        if (isVendorHost(hostOf(href))) {
          return { level: 'strong', reason: 'ad-link' };
        }
        return null;
      }
      if (tag === 'IMG') {
        var imgSrc = String((el.getAttribute && el.getAttribute('src')) || '');
        if (isVendorHost(hostOf(imgSrc))) {
          return { level: 'strong', reason: 'ad-img' };
        }
        // Creatività servita dal sito stesso sotto /ads/ (es.
        // GuessTheHouse): solo con misura banner o token ads.
        if (/\/(ads?|advertising)\//i.test(imgSrc) &&
            (isStandardAdSize(elementSize(el)) || tokens.banner ||
             tokens.sponsored || tokens.promo)) {
          return { level: 'strong', reason: 'ad-img-path' };
        }
        return null;
      }

      // --- Segnali medi: token ambigui + contesto coerente.
      var weakToken = tokens.banner || tokens.sticky || tokens.anchor ||
        tokens.interstitial || tokens.leaderboard || tokens.placeholder ||
        tokens.slot || tokens.wrapper || tokens.promo || tokens.sponsor ||
        tokens.overlay || tokens.popup || tokens.floating || tokens.rail ||
        tokens.adhesion || tokens.outstream || tokens.playlist ||
        tokens.sidebar;
      if (!weakToken) {
        // Placeholder riservato senza token ads (markup del sito o
        // piattaforma gestita): vuoto, monocolore, misura banner o
        // colonna laterale. Vedi isGenericReservedBox per la prudenza.
        if (isGenericReservedBox(el, tokens)) {
          return { level: 'medium', reason: 'generic-reserved-box' };
        }
        // Etichetta "Advertisement" isolata: piccola, solo testo ads.
        if (isAdLabelElement(el) && meaningfulText(el).length === 0) {
          return { level: 'medium', reason: 'ad-label' };
        }
        // Riquadro vuoto monocolore di dimensione banner standard,
        // accanto a un'etichetta ads o dentro un genitore ads:
        // è il placeholder rimasto dopo il blocco di rete.
        if (isStandardAdSize(elementSize(el)) && isEmptyish(el) &&
            !insideGameArea(el)) {
          var parent = el.parentElement;
          if (parent) {
            var pTokens = tokenSet(tokenGroups(parent));
            var vendorParent = false;
            for (var pv in VENDOR_TOKENS) {
              if (pTokens[pv]) { vendorParent = true; break; }
            }
            if (vendorParent || pTokens.ad || pTokens.ads ||
                pTokens.banner || pTokens.slot || pTokens.placeholder ||
                pTokens.sponsored) {
              return { level: 'medium', reason: 'empty-box-in-ad-parent' };
            }
            for (var s = 0; s < parent.children.length; s++) {
              if (parent.children[s] !== el &&
                  isAdLabelElement(parent.children[s])) {
                return { level: 'medium', reason: 'empty-box-ad-label' };
              }
            }
          }
        }
        return null;
      }

      var style = computed(el);
      var rect = rectOf(el);
      var size = elementSize(el);
      var standardSize = isStandardAdSize(size);
      var empty = isEmptyish(el);
      var reserved = reservedHeight(el) >= 40 || hasReservedSpace(el);
      var fixedEdge = false;
      var overlayLike = false;
      if (style && (style.position === 'fixed' || style.position === 'sticky')) {
        if (rect.top <= 4 || Math.abs(window.innerHeight - rect.bottom) <= 4 ||
            rect.left <= 4 || Math.abs(window.innerWidth - rect.right) <= 4) {
          fixedEdge = true;
        }
      }
      if (style && (style.position === 'fixed' || style.position === 'absolute')) {
        if (rect.width >= window.innerWidth * 0.6 &&
            rect.height >= window.innerHeight * 0.5) {
          overlayLike = true;
        }
      }
      var innerAd = descendantAdSignal(el);

      // Overlay/interstitial: copre la pagina e contiene ads.
      if ((tokens.interstitial || tokens.overlay || tokens.popup) &&
          overlayLike && (innerAd || tokens.ad || tokens.ads ||
                          tokens.sponsored || tokens.promo)) {
        return { level: 'overlay', reason: 'interstitial-overlay' };
      }
      if (overlayLike && innerAd &&
          (tokens.interstitial || tokens.overlay || tokens.popup ||
           tokens.promo || tokens.sponsored)) {
        return { level: 'overlay', reason: 'overlay-with-ad' };
      }
      // Sticky/anchor ai bordi con ads dentro o dimensioni banner.
      if ((tokens.sticky || tokens.anchor || tokens.banner ||
           tokens.floating) && fixedEdge &&
          (innerAd || standardSize ||
           (rect.height > 0 && rect.height <= 200 && empty))) {
        return { level: 'medium', reason: 'sticky-anchor' };
      }
      // Leaderboard/banner/mpu-like: dimensioni standard e vuoto/ads.
      if ((tokens.leaderboard || tokens.banner || tokens.slot ||
           tokens.wrapper || tokens.rail) && standardSize &&
          (empty || innerAd)) {
        return { level: 'medium', reason: 'banner-size' };
      }
      // Adhesion/outstream (sticky footer e video in-content delle
      // piattaforme gestite): ai bordi, o vuoto riservato, o con ads.
      if (tokens.adhesion || tokens.outstream) {
        if (overlayLike && innerAd) {
          return { level: 'overlay', reason: 'outstream-overlay' };
        }
        if (fixedEdge || innerAd || (empty && reserved &&
            rect.height >= 40)) {
          return { level: 'medium', reason: 'adhesion-outstream' };
        }
      }
      // Player playlist flottante senza nome vendor (sticky in un
      // angolo, video dentro, pulsante di chiusura o ads dentro):
      // è il player pubblicitario, non un video del gioco.
      if (tokens.playlist && tokens.player &&
          (tokens.sticky || tokens.floating || fixedEdge) && fixedEdge) {
        var hasVideo = !!(el.querySelector &&
          el.querySelector('video, audio'));
        var hasClose = false;
        try {
          var controls = el.querySelectorAll('button, a, [role="button"]');
          for (var ci = 0; ci < controls.length && ci < 20; ci++) {
            if (isCloseControl(controls[ci])) { hasClose = true; break; }
          }
        } catch (e) { /* ignorato */ }
        if (hasVideo && (hasClose || innerAd)) {
          return { level: 'overlay', reason: 'sticky-playlist-player' };
        }
        if (!hasVideo && empty && reserved && rect.height >= 40) {
          return { level: 'medium', reason: 'sticky-playlist-empty' };
        }
      }
      // Colonna laterale vuota riservata (sticky sidebar senza slot
      // riempito): nessun contenuto, solo spazio monocolore.
      if ((tokens.sidebar || tokens.rail) && empty && reserved &&
          meaningfulText(el).length === 0 &&
          (rect.height >= 250 ||
           (rect.width >= 280 && rect.width <= 380 &&
            rect.height >= 90))) {
        return { level: 'medium', reason: 'empty-sidebar-column' };
      }
      // Placeholder monocolore vuoto con spazio riservato: è il riquadro
      // che resta quando la rete blocca l'ad. Dentro l'area gioco si
      // tocca solo con misura banner standard esatta (sopra la board),
      // altrimenti potrebbe essere loading del gioco.
      if (tokens.placeholder && empty && reserved &&
          (standardSize || reservedHeight(el) >= 50 ||
           rect.height >= 50) &&
          (!insideGameArea(el) || standardSize)) {
        return { level: 'medium', reason: 'ad-placeholder-empty' };
      }
      // Wrapper/slot vuoto riservato, con fondo monocolore o altezza
      // da banner: residuo pubblicitario (stessa prudenza in area gioco).
      if ((tokens.slot || tokens.wrapper || tokens.placeholder) && empty &&
          reserved && rect.height >= 50 &&
          (!insideGameArea(el) || standardSize) &&
          meaningfulText(el).length === 0) {
        return { level: 'medium', reason: 'empty-reserved-wrapper' };
      }
      // Anche con token deboli, un riquadro riservato generico che
      // sfugge alle regole sopra (es. banner vuoto monocolore senza
      // misura standard ma con min-height riservato) va collassato.
      if (isGenericReservedBox(el, tokens)) {
        return { level: 'medium', reason: 'generic-reserved-box' };
      }
      // Interstitial dichiarato, fisso, con ads dentro.
      if (tokens.interstitial && fixedEdge && innerAd) {
        return { level: 'overlay', reason: 'interstitial-fixed' };
      }
      return null;
    } catch (e) { return null; }
  }

  /* ------------------------------------------------------------------ */
  /* Rimozione e collasso dei genitori                                   */
  /* ------------------------------------------------------------------ */

  var countedAds = (typeof WeakSet === 'function') ? new WeakSet() : null;

  // CSS solo per gli inequivocabili vendor: evita il flash del
  // placeholder senza rischiare di nascondere contenuto gioco prima
  // che la classificazione prudente lo abbia guardato.
  var AD_CSS_SELECTORS = [
    'ins.adsbygoogle',
    '.google-auto-placed',
    '[id^="div-gpt-ad"]',
    'iframe[id^="google_ads_frame"]',
    'iframe[src*="doubleclick.net"]',
    'iframe[src*="googlesyndication.com"]',
    'iframe[src*="googleadservices.com"]',
    'iframe[src*="amazon-adsystem.com"]',
    'iframe[src*="taboola.com"]',
    'iframe[src*="outbrain.com"]',
    'iframe[src*="criteo.com"]',
    'iframe[src*="adnxs.com"]',
    // Slot delle piattaforme gestite: nomi vendor inequivocabili con
    // confine di token (trattino), mai sottostringhe generiche.
    // :not(:has(...)) evita di nascondere un contenitore vendor che
    // in realtà ospita controlli del gioco (canvas/input/pulsanti):
    // in quel caso decide la classificazione prudente, non il CSS.
    '.adthrive-ad:not(:has(canvas,input,select,textarea,form,button))',
    '[id^="adthrive-"]:not(:has(canvas,input,select,textarea,form,button))',
    '[class*="adthrive-ad-"]:not(:has(canvas,input,select,textarea,form,button))',
    '.raptive-ad:not(:has(canvas,input,select,textarea,form,button))',
    '[id^="raptive-"]:not(:has(canvas,input,select,textarea,form,button))',
    '[class*="raptive-ad-"]:not(:has(canvas,input,select,textarea,form,button))',
    '.mv-ad-box:not(:has(canvas,input,select,textarea,form,button))',
    '[id^="ezoic-pub-ad-placeholder"]:not(:has(canvas,input,select,textarea,form,button))',
    '[data-adthrive-placeholder]:not(:has(canvas,input,select,textarea,form,button))',
    '[data-raptive-placeholder]:not(:has(canvas,input,select,textarea,form,button))',
    '[data-mediavine-ad]:not(:has(canvas,input,select,textarea,form,button))',
    '[data-ezoic-placeholder]:not(:has(canvas,input,select,textarea,form,button))',
    // Snigel/AdEngine (Angle): slot adngin-* riservati anti-CLS.
    '[id^="adngin-"]:not(:has(canvas,input,select,textarea,form,button))',
    '[class*="adngin-"]:not(:has(canvas,input,select,textarea,form,button))',
    '[data-adngin]:not(:has(canvas,input,select,textarea,form,button))',
    // Freestar nel menu (GuessTheHouse): classe menu-ad.
    '.menu-ad:not(:has(canvas,input,select,textarea,form,button))',
    'iframe[src*="raptive.com"]', 'iframe[src*="adthrive.com"]',
    'iframe[src*="mediavine.com"]', 'iframe[src*="ezoic.com"]',
    'iframe[src*="freestar.com"]', 'iframe[src*="playwire.com"]',
    'iframe[src*="venatus.com"]', 'iframe[src*="nitropay.com"]',
    'iframe[src*="snigelweb.com"]', 'iframe[src*="pub.network"]',
    'iframe[src*="btloader.com"]', 'iframe[src*="longitudeads.com"]',
    'iframe[src*="intergient.com"]', 'iframe[src*="ezodn.com"]',
    'iframe[src*="aps.amazon.com"]'
  ];

  function injectAdStyle() {
    try {
      if (document.getElementById('filiquiz-protection-style')) return;
      var style = document.createElement('style');
      style.id = 'filiquiz-protection-style';
      style.textContent = AD_CSS_SELECTORS.join(',') +
        '{display:none!important;visibility:hidden!important;' +
        'height:0!important;min-height:0!important;margin:0!important;' +
        'padding:0!important;border:0!important;}';
      (document.head || document.documentElement).appendChild(style);
    } catch (e) { /* ignorato */ }
  }

  function collapseStyles(el) {
    try {
      el.setAttribute('data-filiquiz-collapsed', '1');
      el.style.setProperty('display', 'none', 'important');
      el.style.setProperty('height', '0', 'important');
      el.style.setProperty('min-height', '0', 'important');
      el.style.setProperty('max-height', '0', 'important');
      el.style.setProperty('margin', '0', 'important');
      el.style.setProperty('padding', '0', 'important');
      el.style.setProperty('border', '0', 'important');
      el.style.setProperty('flex', '0 0 0px', 'important');
      el.setAttribute('aria-hidden', 'true');
    } catch (e) { /* ignorato */ }
  }

  // Ripristina un elemento collassato da noi (auto-guarigione sotto).
  function restoreCollapsed(el) {
    try {
      el.removeAttribute('data-filiquiz-collapsed');
      el.removeAttribute('aria-hidden');
      ['display', 'height', 'min-height', 'max-height', 'margin',
       'padding', 'border', 'flex', 'pointer-events'].forEach(function (prop) {
        el.style.removeProperty(prop);
      });
    } catch (e) { /* ignorato */ }
  }

  // Auto-guarigione (v3.5.1, casi reali Spotle/Angle/Rankdle): i nodi
  // NON vengono più rimossi dal DOM, solo collassati, perché React/
  // Svelte/Vue tengono riferimenti ai nodi che gestiscono e rimuoverli
  // rompe il gioco (schermata bianca / "Something went wrong"). Se poi
  // dentro un contenitore collassato compare contenuto vero del gioco
  // (era un contenitore strutturale ancora vuoto al primo passaggio,
  // es. .rails-wrapper di Rankdle), lo si ripristina. Una creatività
  // pubblicitaria non contiene input/canvas né pulsanti di gioco,
  // quindi gli slot ads restano collassati.
  function healCollapsed() {
    try {
      var collapsed = document.querySelectorAll('[data-filiquiz-collapsed]');
      for (var i = 0; i < collapsed.length; i++) {
        var el = collapsed[i];
        try {
          var heal = false;
          if (el.querySelector &&
              el.querySelector('canvas, input, select, textarea, form')) {
            heal = true;
          } else if (el.querySelector &&
              el.querySelector('iframe[src*="youtube"], iframe[src*="vimeo"], iframe[src*="spotify"], video')) {
            heal = true; // embed di contenuto (clip Rankdle)
          } else {
            var text = meaningfulText(el);
            if (text.length > 60 && hasGameWords(text)) heal = true;
            // Molti controlli con testo + testo vero: è una pagina/
            // sezione del sito renderizzata dentro il contenitore
            // collassato da vuoto (SPA Rankdle), non una creatività.
            if (!heal && text.length > 40 && el.querySelectorAll) {
              var ctrls = el.querySelectorAll('button, a, [role="button"]');
              var withText = 0;
              for (var k = 0; k < ctrls.length && k < 60; k++) {
                if (elementText(ctrls[k]).length >= 2 &&
                    !isCloseControl(ctrls[k])) withText++;
              }
              if (withText >= 3) heal = true;
            }
            if (!heal && el.querySelectorAll) {
              var controls = el.querySelectorAll('button, a, [role="button"]');
              for (var j = 0; j < controls.length && j < 40; j++) {
                var ct = elementText(controls[j]);
                if (ct.length >= 3 && hasGameWords(ct) &&
                    !isCloseControl(controls[j])) { heal = true; break; }
              }
            }
          }
          if (heal) restoreCollapsed(el);
        } catch (e) { /* singolo elemento ignorato */ }
      }
    } catch (e) { /* ignorato */ }
  }

  // Velo vuoto a tutto schermo (caso reale Food Guesser): la modale
  // anti-adblock svuotata lascia un contenitore fisso trasparente che
  // intercetta ogni click e il gioco non parte. Un elemento fisso che
  // copre quasi tutto lo schermo, senza testo significativo e senza
  // controlli visibili, non è contenuto: si collassa e si rende
  // trasparente ai click. Modali vere del gioco hanno testo/pulsanti.
  function sweepEmptyVeils() {
    try {
      var els = document.querySelectorAll('div, section, aside');
      var swept = 0;
      for (var i = 0; i < els.length && swept < 20; i++) {
        var el = els[i];
        try {
          if (el === document.body || el === document.documentElement) continue;
          if (el.getAttribute && el.getAttribute('data-filiquiz-collapsed')) continue;
          var style = computed(el);
          if (!style || style.position !== 'fixed') continue;
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          if (style.pointerEvents === 'none') continue;
          var rect = rectOf(el);
          if (rect.width < window.innerWidth * 0.85 ||
              rect.height < window.innerHeight * 0.85) continue;
          // Testo VISIBILE: il contenuto nascosto/collassato della
          // modale anti-adblock resta nel DOM ma non si vede.
          if (normalizeText(el.innerText || '').length > 0) continue;
          if (el.querySelector &&
              el.querySelector('canvas, input, select, textarea, video, form')) continue;
          var visibleControl = false;
          var controls = el.querySelectorAll ?
            el.querySelectorAll('button, a, [role="button"]') : [];
          for (var j = 0; j < controls.length && j < 40; j++) {
            if (isVisible(controls[j]) &&
                elementText(controls[j]).length >= 2) {
              visibleControl = true; break;
            }
          }
          if (visibleControl) continue;
          collapseStyles(el);
          el.style.setProperty('pointer-events', 'none', 'important');
          swept++;
        } catch (e) { /* singolo velo ignorato */ }
      }
      if (swept > 0) report('ads', swept);
    } catch (e) { /* ignorato */ }
  }

  // Azzera solo lo spazio riservato (min-height/larghezza colonna/
  // margini), senza display:none: per antenati strutturali o root
  // dell'app che potrebbero ricevere contenuto del gioco in seguito.
  function zeroReservedStyles(el) {
    try {
      el.style.setProperty('min-height', '0', 'important');
      el.style.setProperty('min-width', '0', 'important');
      el.style.setProperty('margin', '0', 'important');
      el.style.setProperty('padding', '0', 'important');
      el.style.setProperty('flex-basis', 'auto', 'important');
    } catch (e) { /* ignorato */ }
  }

  // Il genitore può sparire insieme al figlio ads? Solo se, tolto il
  // figlio, non resta nulla di significativo e non è struttura/gioco.
  function canCollapseParent(parent, childRoot) {
    try {
      if (!parent || parent === document.body ||
          parent === document.documentElement) return false;
      var tag = tagOf(parent);
      if (tag === 'MAIN' || tag === 'FORM' || tag === 'HTML' ||
          tag === 'BODY' || tag === 'HEAD') return false;
      var tokens = tokenSet(tokenGroups(parent));
      if (looksLikeConsent(parent, tokens)) return false;
      if (hasGameToken(tokens)) return false;
      if (tokens.content || tokens.app || tokens.root || tokens.page ||
          tokens.layout || tokens.article) return false;
      // Semantici strutturali: solo se dichiarano ads loro stessi
      // (token ad/vendor gestito/sticky-adhesion).
      var vendorParent = false;
      for (var v in VENDOR_TOKENS) {
        if (tokens[v]) { vendorParent = true; break; }
      }
      if ((tag === 'HEADER' || tag === 'NAV' || tag === 'FOOTER' ||
           tag === 'ARTICLE') &&
          !(vendorParent || tokens.ad || tokens.ads ||
            tokens.sponsored || tokens.banner || tokens.sidebar ||
            tokens.adhesion || tokens.outstream)) {
        return false;
      }
      // Altri figli: solo vuoti/etichette ads/chiudi/spaziatori.
      for (var i = 0; i < parent.childNodes.length; i++) {
        var node = parent.childNodes[i];
        if (node === childRoot) continue;
        if (node.nodeType === 3) {
          var t = normalizeText(node.textContent || '');
          if (t && AD_LABEL_TEXTS.indexOf(t) === -1) return false;
        } else if (node.nodeType === 1) {
          if (tagOf(node) === 'BR' || tagOf(node) === 'HR') continue;
          if (isAdLabelElement(node)) continue;
          if (!isEmptyish(node)) return false;
          // Un fratello vuoto ma grande e con contenuto potenziale
          // (img con alt, iframe non-ad) è già escluso da isEmptyish.
        }
      }
      return true;
    } catch (e) { return false; }
  }

  // Risale ai wrapper che contengono solo questa pubblicità.
  function climbRoot(el) {
    var root = el;
    var depth = 0;
    while (depth < 8) {
      var parent = root.parentElement;
      if (!parent || !canCollapseParent(parent, root)) break;
      root = parent;
      depth++;
    }
    return root;
  }

  // Dopo la rimozione, gli antenati rimasti vuoti spariscono o
  // collassano (min-height/margin/padding riservati azzerati).
  function cleanupAncestors(ancestors, removedHeight) {
    for (var i = 0; i < ancestors.length; i++) {
      var el = ancestors[i];
      try {
        if (!el.isConnected) continue;
        if (el === document.body || el === document.documentElement) continue;
        if (!isEmptyish(el) || meaningfulText(el).length > 0) {
          // Resta contenuto vero: azzera l'altezza minima riservata se
          // era un wrapper ads dichiarato, oppure se il min-height
          // (inline o da CSS, come nelle colonne/banner Raptive) era
          // evidentemente lo spazio dell'ad appena tolta: vincolo
          // attivo (l'altezza è il min-height) e l'ad ne occupava una
          // fetta consistente. Mai su main/gioco/root dell'app.
          var t = tokenSet(tokenGroups(el));
          var inlineMin = el.style ? px(el.style.minHeight) : 0;
          var computedMin = reservedHeight(el);
          var vendorAncestor = false;
          for (var vv in VENDOR_TOKENS) {
            if (t[vv]) { vendorAncestor = true; break; }
          }
          var reservedForAd = inlineMin >= 40 && removedHeight >= 40 &&
            removedHeight >= inlineMin * 0.4 &&
            rectOf(el).height <= inlineMin + 24 &&
            tagOf(el) !== 'MAIN' && !hasGameToken(t);
          var cssReservedForAd = computedMin >= 40 &&
            removedHeight >= 40 &&
            removedHeight >= computedMin * 0.6 &&
            rectOf(el).height <= computedMin + 24 &&
            tagOf(el) !== 'MAIN' && !hasGameToken(t) &&
            !t.content && !t.app && !t.root && !t.page && !t.layout &&
            !t.article;
          if (((vendorAncestor || t.ad || t.ads || t.placeholder ||
                t.slot || t.wrapper || t.sidebar || t.rail) &&
               computedMin >= 40) || reservedForAd || cssReservedForAd) {
            el.style.setProperty('min-height', '0', 'important');
          }
          continue;
        }
        var tag = tagOf(el);
        var tokens = tokenSet(tokenGroups(el));
        // Main e contenitori di gioco/root: mai rimossi né nascosti
        // (il gioco potrebbe renderizzarci dentro dopo); al massimo
        // si azzera lo spazio riservato all'ad appena tolta.
        if (tag === 'MAIN' || hasGameToken(tokens) || tokens.app ||
            tokens.root) {
          if (hasReservedSpace(el)) zeroReservedStyles(el);
          continue;
        }
        var structural = tag === 'HEADER' || tag === 'NAV' ||
          tag === 'FOOTER' || tag === 'ARTICLE' ||
          tokens.content || tokens.page || tokens.layout;
        var rect = rectOf(el);
        var reservedBox = hasReservedSpace(el) ||
          hasMonocolorBackground(el) && rect.height >= 40 ||
          (rect.width >= 280 && rect.width <= 380 &&
           rect.height >= 90);
        if (!structural && (tag === 'DIV' || tag === 'SECTION' ||
            tag === 'ASIDE' || tag === 'FIGURE' || tag === 'CENTER' ||
            tag === 'SPAN' || tag === 'LI')) {
          collapseStyles(el); // mai remove(): vedi healCollapsed
        } else if (structural && reservedBox &&
                   !tokens.content && !tokens.page && !tokens.layout) {
          collapseStyles(el);
        } else if (reservedBox) {
          zeroReservedStyles(el);
        }
      } catch (e) { /* singolo antenato ignorato */ }
    }
  }

  // Genitore grid: togliere la colonna/riga ads lascia un track vuoto
  // (il contenuto non si allarga). Se il track corrisponde alla misura
  // dell'ad rimossa e i figli rimasti sono tracks-1, il track sparisce
  // e la colonna più larga rimasta diventa flessibile.
  function adjustGridParent(parent, rootIndex, childCountBefore, rect) {
    try {
      if (!parent || !parent.isConnected || rootIndex < 0) return;
      if (parent === document.body || parent === document.documentElement) return;
      if (!parent.children || parent.children.length === 0) return;
      // Il nodo collassato resta nel DOM (mai remove): i figli sono
      // gli stessi di prima, il track va tolto comunque.
      if (parent.children.length !== childCountBefore &&
          parent.children.length !== childCountBefore - 1) return;
      var style = computed(parent);
      if (!style || (style.display !== 'grid' &&
                     style.display !== 'inline-grid')) return;
      var parentRect = rectOf(parent);

      var colTracks = String(style.gridTemplateColumns || '')
        .split(/\s+/).filter(Boolean);
      if (colTracks.length === childCountBefore &&
          rootIndex < colTracks.length && rect.width >= 80 &&
          Math.abs(px(colTracks[rootIndex]) - rect.width) <= 40) {
        colTracks.splice(rootIndex, 1);
        if (colTracks.length) {
          var gap = px(style.columnGap);
          var sum = colTracks.reduce(function (acc, track) {
            return acc + px(track);
          }, 0) + gap * Math.max(0, colTracks.length - 1);
          if (sum < parentRect.width - 20) {
            var widest = 0;
            colTracks.forEach(function (track, idx) {
              if (px(track) > px(colTracks[widest])) widest = idx;
            });
            colTracks[widest] = '1fr';
          }
          parent.style.setProperty('grid-template-columns',
            colTracks.join(' '), 'important');
        }
        return;
      }

      var rowTracks = String(style.gridTemplateRows || '')
        .split(/\s+/).filter(Boolean);
      if (rowTracks.length === childCountBefore &&
          rootIndex < rowTracks.length && rect.height >= 40 &&
          Math.abs(px(rowTracks[rootIndex]) - rect.height) <= 40) {
        rowTracks.splice(rootIndex, 1);
        if (rowTracks.length) {
          parent.style.setProperty('grid-template-rows',
            rowTracks.join(' '), 'important');
        }
      }
    } catch (e) { /* ignorato */ }
  }

  // Sticky/anchor rimossi: ripristina lo spazio che spingevano su
  // html/body (margin/padding pari all'altezza del banner, overflow,
  // position) e le classi di stato ads sul body.
  function restoreAfterSticky(root, info) {
    try {
      var height = info.height || 0;
      [document.documentElement, document.body].forEach(function (node) {
        if (!node || !node.style) return;
        ['paddingTop', 'paddingBottom', 'marginTop', 'marginBottom']
          .forEach(function (prop) {
            var value = px(node.style[prop]);
            if (value > 0 && height > 0 &&
                Math.abs(value - height) <= 32) {
              node.style[prop] = '';
            }
          });
        if (node.style.overflow === 'hidden' &&
            (info.overlay || info.fixedEdge)) {
          node.style.overflow = '';
        }
        if (node === document.body && node.style.position === 'fixed') {
          var top = px(node.style.top);
          if (top < 0 && height > 0 && Math.abs(-top - height) <= 32) {
            node.style.position = '';
            node.style.top = '';
          }
        }
        // Classi di stato tipo has-sticky-ad / anchor-ad-open /
        // has-adthrive-sticky-footer / raptive-sticky-loaded: sono
        // quelle con cui le piattaforme gestite riservano padding
        // su html/body per sticky footer/header.
        if (node.classList) {
          var toRemove = [];
          for (var i = 0; i < node.classList.length; i++) {
            var cls = node.classList[i];
            var toks = tokensFromString(cls);
            var set = tokenSet([toks]);
            var vendorClass = false;
            for (var v in VENDOR_TOKENS) {
              if (set[v]) { vendorClass = true; break; }
            }
            if ((set.ad || set.ads || vendorClass) &&
                (set.sticky || set.anchor || set.open || set.has ||
                 set.banner || set.visible || set.footer ||
                 set.header || set.active || set.loaded ||
                 set.adhesion)) {
              toRemove.push(cls);
            }
          }
          toRemove.forEach(function (cls) { node.classList.remove(cls); });
        }
      });
      if (info.overlay) restoreScroll();
    } catch (e) { /* ignorato */ }
  }

  function collectElements() {
    // Tutti gli elementi (anche shadow DOM aperti), con tetto.
    var out = [];
    var stack = [];
    if (document.documentElement) stack.push(document.documentElement);
    while (stack.length && out.length < 20000) {
      var node = stack.pop();
      out.push(node);
      try {
        if (node.shadowRoot) {
          var shadowChildren = node.shadowRoot.children;
          for (var s = shadowChildren.length - 1; s >= 0; s--) {
            stack.push(shadowChildren[s]);
          }
        }
        var children = node.children;
        if (children) {
          for (var i = children.length - 1; i >= 0; i--) {
            stack.push(children[i]);
          }
        }
      } catch (e) { /* ramo ignorato */ }
    }
    return out;
  }

  function depthOf(el) {
    var depth = 0;
    var node = el;
    while (node && node.parentElement) {
      depth++;
      node = node.parentElement;
      if (depth > 100) break;
    }
    return depth;
  }

  function scanAds() {
    var removedCount = 0;
    try {
      var elements = collectElements();
      var candidates = [];
      for (var i = 0; i < elements.length; i++) {
        var el = elements[i];
        try {
          if (!el.isConnected && el !== document.documentElement) continue;
          // Già collassato da noi (o dentro un collassato): non
          // riclassificare né ricontare; healCollapsed lo ripristina
          // se dentro compare contenuto vero.
          if (el.getAttribute && el.getAttribute('data-filiquiz-collapsed')) continue;
          if (el.closest && el.closest('[data-filiquiz-collapsed]')) continue;
          var cls = classifyElement(el);
          if (!cls) continue;
          if (hasProtectedContent(el, cls.level)) continue;
          candidates.push({ el: el, level: cls.level, reason: cls.reason });
        } catch (e) { /* singolo elemento ignorato */ }
      }
      if (!candidates.length) return 0;

      // Solo i candidati più esterni: genitori e figli contano una volta.
      candidates.sort(function (a, b) { return depthOf(a.el) - depthOf(b.el); });
      var topmost = [];
      candidates.forEach(function (cand) {
        var nested = topmost.some(function (kept) {
          return kept.el !== cand.el && kept.el.contains(cand.el);
        });
        if (!nested) topmost.push(cand);
      });

      var removals = 0;
      topmost.forEach(function (cand) {
        try {
          if (removals >= 200) return;
          if (!cand.el.isConnected) return;
          if (countedAds && countedAds.has(cand.el)) {
            // Già contato e ancora presente (rimozione fallita prima):
            // riprova a toglierlo senza ricontarlo.
          }
          var root = climbRoot(cand.el);
          if (!root.isConnected) return;

          // Conteggio: candidati topmost dentro la radice rimossa.
          // Wrapper generico con 2 slot = 2; sidebar ads con 2 slot
          // dentro = 1 contenitore (il candidato esterno è la sidebar).
          var inside = topmost.filter(function (other) {
            return other.el === root || root.contains(other.el);
          });
          var fresh = inside.filter(function (other) {
            return !(countedAds && countedAds.has(other.el));
          });

          var rect = rectOf(root);
          var style = computed(root);
          var candStyle = computed(cand.el);
          var info = {
            height: rect.height || elementSize(root).height || 0,
            fixedEdge: !!((style && (style.position === 'fixed' ||
                                     style.position === 'sticky')) ||
                          (candStyle && (candStyle.position === 'fixed' ||
                                         candStyle.position === 'sticky'))),
            overlay: cand.level === 'overlay' ||
              cand.level === 'antiadblock' ||
              (style && style.position === 'fixed' &&
               rect.width >= window.innerWidth * 0.6 &&
               rect.height >= window.innerHeight * 0.5)
          };

          var ancestors = [];
          var node = root.parentElement;
          while (node && ancestors.length < 8) {
            ancestors.push(node);
            node = node.parentElement;
          }
          // Catena radice+antenati con posizione nel genitore, per
          // aggiustare la griglia anche quando a sparire è la colonna
          // che conteneva lo slot (non solo lo slot stesso).
          var chain = [];
          [root].concat(ancestors).forEach(function (chainNode) {
            var parent = chainNode.parentElement;
            var index = -1;
            var count = 0;
            if (parent && parent.children) {
              count = parent.children.length;
              for (var ci = 0; ci < parent.children.length; ci++) {
                if (parent.children[ci] === chainNode) index = ci;
              }
            }
            chain.push({
              node: chainNode, parent: parent, index: index,
              count: count, rect: rectOf(chainNode)
            });
          });

          // Mai root.remove(): i framework (React/Svelte/Vue) tengono
          // riferimenti ai nodi gestiti; rimuoverli rompe il gioco
          // (Spotle/Angle). Il collasso chiude lo spazio allo stesso
          // modo ed è reversibile (healCollapsed).
          collapseStyles(root);

          fresh.forEach(function (other) {
            if (countedAds) countedAds.add(other.el);
          });
          if (countedAds) countedAds.add(cand.el);
          removedCount += fresh.length;
          removals++;

          cleanupAncestors(ancestors, info.height);
          chain.forEach(function (entry) {
            if (entry.node.getAttribute &&
                entry.node.getAttribute('data-filiquiz-collapsed') &&
                entry.parent && entry.parent.isConnected) {
              adjustGridParent(entry.parent, entry.index, entry.count,
                entry.rect);
            }
          });
          if (info.fixedEdge || info.overlay) restoreAfterSticky(root, info);
        } catch (e) { /* singolo contenitore ignorato */ }
      });
    } catch (e) { /* ignorato */ }
    if (removedCount > 0) report('ads', removedCount);
    return removedCount;
  }

  /* ------------------------------------------------------------------ */
  /* Avvio e osservazione continua                                       */
  /* ------------------------------------------------------------------ */
  var scanScheduled = false;
  var scanTimer = null;
  var scanCount = 0;
  var lastScanAt = 0;
  var startedAt = Date.now();
  var MAX_SCANS = 8000; // tetto di sicurezza, con throttling sotto

  // Prima scansione solo dopo l'idratazione del framework: toccare il
  // DOM mentre React/Svelte/Vue stanno montando la pagina rompe il
  // gioco (casi reali Spotle/Angle/Rankdle). Le ads sono già bloccate
  // a rete, quindi aspettare ~1,5 s non lascia passare pubblicità:
  // al massimo un placeholder vuoto resta visibile un attimo.
  var FIRST_SCAN_DELAY = 1500;

  function scan(force) {
    try {
      if (scanCount >= MAX_SCANS && !force) return;
      if (!force && Date.now() - startedAt < FIRST_SCAN_DELAY) return;
      scanCount++;
      lastScanAt = Date.now();
      injectAdStyle();
      healCollapsed();
      scanConsent();
      scanAds();
      sweepEmptyVeils();
    } catch (e) { /* ignorato */ }
  }

  function scheduleScan() {
    if (scanScheduled || scanCount >= MAX_SCANS) return;
    // Primi secondi: reattivo. Dopo: throttling più largo, ma
    // l'osservazione non si spegne (ads tardive, SPA, livelli nuovi).
    var minInterval = (Date.now() - startedAt < 20000) ? 100 : 600;
    var wait = Math.max(0, minInterval - (Date.now() - lastScanAt));
    var untilFirst = FIRST_SCAN_DELAY - (Date.now() - startedAt);
    if (untilFirst > wait) wait = untilFirst;
    scanScheduled = true;
    scanTimer = setTimeout(function () {
      scanScheduled = false;
      scanTimer = null;
      scan();
    }, wait);
  }

  function scheduleBurst() {
    scheduleScan();
    setTimeout(scheduleScan, 350);
    setTimeout(scheduleScan, 1200);
  }

  function start() {
    try {
      denyNotifications();
      [1600, 2200, 3000, 4000, 6000, 10000, 15000,
       30000, 60000].forEach(function (delay) {
        setTimeout(function () { scan(); }, delay);
      });
      // Controllo periodico leggero per ads molto tardive.
      setInterval(function () { scan(); }, 20000);

      if (typeof MutationObserver === 'function' && document.documentElement) {
        var observer = new MutationObserver(function (mutations) {
          try {
            for (var i = 0; i < mutations.length; i++) {
              var m = mutations[i];
              if (m.type === 'attributes') { scheduleScan(); return; }
              for (var j = 0; j < m.addedNodes.length; j++) {
                if (m.addedNodes[j].nodeType === 1) {
                  scheduleScan();
                  return;
                }
              }
            }
            // Solo rimozioni: niente da ricontrollare (il collasso dei
            // genitori lo facciamo noi al momento della rimozione).
          } catch (e) { scheduleScan(); }
        });
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['class', 'id', 'src', 'aria-label', 'title',
                            'style', 'data-ad-status']
        });
      }

      // SPA: navigazione senza ricaricare la pagina.
      try {
        ['pushState', 'replaceState'].forEach(function (method) {
          var original = history[method];
          if (typeof original !== 'function') return;
          history[method] = function () {
            var result = original.apply(this, arguments);
            scheduleBurst();
            return result;
          };
        });
        window.addEventListener('popstate', scheduleBurst);
        window.addEventListener('hashchange', scheduleBurst);
      } catch (e) { /* ignorato */ }

      var resizeTimer = null;
      window.addEventListener('resize', function () {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(scheduleScan, 250);
      });
    } catch (e) { /* ignorato */ }
  }

  try {
    denyNotifications();
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
      start();
    }
  } catch (e) { /* ignorato */ }
})();

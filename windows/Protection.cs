// FiliQuiz v3.1.0 — modulo blocchi (pubblicità, traccianti, banner consenso).
//
// Regole (richiesta di Filippo, interpretazione vincolante):
//  - banner di consenso mai visibili: si rifiuta in automatico, MAI "Accetta"
//    (la parte visiva/click sta in protection.js, iniettato nelle pagine gioco);
//  - cookie di terze parti e traccianti bloccati; restano solo cookie e
//    localStorage essenziali di prima parte, per progressi e serie daily
//    (il profilo WebView2 persistente non viene toccato da questo modulo);
//  - notifiche sempre negate in silenzio (PermissionRequested nel coordinatore
//    + override in protection.js);
//  - pubblicità e traccianti bloccati a livello di rete (questo file) e con
//    filtri cosmetici prudenti (protection.js); popup pubblicitari bloccati
//    dal coordinatore (NewWindowRequested + IsAllowedNavigation);
//  - i giochi non si devono rompere: gli host dei giochi e le risorse
//    essenziali note sono in allowlist e NON vengono mai bloccati, anche se
//    il nome contiene parole come "ads". Gli host sconosciuti non in lista
//    nera passano (default-allow sulle risorse): bloccare tutto il resto
//    romperebbe CDN, immagini e API che i 23 siti possono usare domani.
//
// Integrazione prevista nel coordinatore (Program.cs), in sintesi:
//  - WebResourceRequested (filtro "*"): se Protection.IsBlockedUrl(url, out _)
//    rispondere con una risposta vuota 204/403 invece di far partire la rete;
//  - navigazioni e nuove finestre: consentire solo se
//    Protection.IsAllowedNavigation(url);
//  - PermissionRequested: negare sempre le notifiche (e in generale negare);
//  - iniettare protection.js con AddScriptToExecuteOnDocumentCreatedAsync
//    solo nelle pagine gioco, e ascoltare i suoi postMessage
//    {type:"protection", kind:"consent"|"ads", count:n} per i conteggi.
//
// Questo file non ha dipendenze nuove: solo la libreria standard .NET 8.

using System;
using System.Collections.Generic;

namespace FiliQuiz
{
    internal static class Protection
    {
        // ------------------------------------------------------------------
        // Allowlist: host dei 23 giochi (15 host distinti).
        // Il confronto vale per l'host esatto e per i suoi sottodomini
        // (es. "www.ed0.it" copre anche eventuali sottodomini di www.ed0.it,
        // ma NON altri sottodomini di ed0.it diversi da quelli elencati:
        // per questo apex e www sono elencati entrambi dove servono).
        // Nota: "pietroppeter.github.io" è l'host esatto del gioco Wordle IT;
        // NON si consente tutto github.io.
        // ------------------------------------------------------------------
        internal static readonly string[] GameHosts =
        {
            "angle.wtf",
            "ed0.it",
            "www.ed0.it",
            "dialed.gg",
            "flagle-game.com",
            "foodguessr.com",
            "www.foodguessr.com",
            "guessthe.house",
            "highguessr-449b5.web.app",
            "nerdlegame.com",
            "quordlegame.org",
            "rankdle.com",
            "magnitudle.com",
            "spotle.io",
            "timdle.com",
            "www.timdle.com",
            "timeguessr.com",
            "pietroppeter.github.io",
        };

        // ------------------------------------------------------------------
        // Allowlist: risorse essenziali plausibili dei giochi.
        // Font, CDN di librerie, immagini, mappe, backend Firebase e audio.
        // Per googleapis.com NON si consente tutto il dominio: solo gli host
        // di servizio utili ai giochi (mappe, font, Firestore, login Firebase,
        // storage). Gli host Google di misura/pubblicità stanno in lista nera
        // con i loro domini propri (google-analytics.com, googletagmanager.com,
        // googlesyndication.com, doubleclick.net, ...).
        // ------------------------------------------------------------------
        internal static readonly string[] EssentialHosts =
        {
            // Guscio dell'app (host virtuale locale): mai bloccare.
            "filiquiz.local",

            // Font e librerie da CDN pubbliche.
            "fonts.googleapis.com",
            "fonts.gstatic.com",
            "www.gstatic.com",
            "maps.gstatic.com",
            "cdnjs.cloudflare.com",
            "cdn.jsdelivr.net",
            "unpkg.com",
            "code.jquery.com",

            // Immagini libere (FoodGuessr, GuessTheHouse, ecc.).
            "upload.wikimedia.org",
            "commons.wikimedia.org",

            // Audio e copertine Spotify (Spotle).
            "i.scdn.co",
            "p.scdn.co",
            "scdn.co",
            "spotifycdn.com",

            // Mappe e tessere cartografiche (TimeGuessr, HighGuessr, ecc.).
            "tile.openstreetmap.org",
            "basemaps.cartocdn.com",
            "server.arcgisonline.com",
            "services.arcgisonline.com",
            "maps.googleapis.com",

            // Backend Firebase / Google di servizio (salvataggi, daily, login).
            "firebaseio.com",
            "firestore.googleapis.com",
            "identitytoolkit.googleapis.com",
            "securetoken.googleapis.com",
            "firebasestorage.googleapis.com",
            "storage.googleapis.com",
            "www.googleapis.com",
        };

        // Tutti gli host consentiti (giochi + essenziali), per comodità
        // del coordinatore e per i conteggi.
        internal static readonly string[] AllowedHosts = Concat(GameHosts, EssentialHosts);

        // ------------------------------------------------------------------
        // Lista nera curata: (dominio, motivo).
        // Il confronto vale per il dominio e tutti i suoi sottodomini
        // (es. "doubleclick.net" blocca anche "googleads.g.doubleclick.net"),
        // ma mai per nomi simili che non sono sottodomini veri
        // (es. "notdoubleclick.example" e "doubleclick.net.evil.example"
        // NON sono bloccati da questa voce).
        // L'allowlist ha sempre la precedenza: un host consentito non viene
        // mai bloccato, anche se una voce qui sotto lo coprisse.
        // ------------------------------------------------------------------
        private static readonly (string Domain, string Reason)[] Blocked =
        {
            // --- Pubblicità Google ---
            ("doubleclick.net", "pubblicita"),
            ("googlesyndication.com", "pubblicita"),
            ("googleadservices.com", "pubblicita"),
            ("googletagservices.com", "pubblicita"),
            ("adservice.google.com", "pubblicita"),
            ("pagead2.googlesyndication.com", "pubblicita"),
            ("fundingchoicesmessages.google.com", "consenso"),
            ("2mdn.net", "pubblicita"),
            ("admob.com", "pubblicita"),

            // --- Reti pubblicitarie e aste in tempo reale ---
            ("amazon-adsystem.com", "pubblicita"),
            ("assoc-amazon.com", "pubblicita"),
            ("criteo.com", "pubblicita"),
            ("criteo.net", "pubblicita"),
            ("taboola.com", "pubblicita"),
            ("outbrain.com", "pubblicita"),
            ("mgid.com", "pubblicita"),
            ("revcontent.com", "pubblicita"),
            ("adnxs.com", "pubblicita"),
            ("rubiconproject.com", "pubblicita"),
            ("pubmatic.com", "pubblicita"),
            ("openx.net", "pubblicita"),
            ("smartadserver.com", "pubblicita"),
            ("teads.tv", "pubblicita"),
            ("casalemedia.com", "pubblicita"),
            ("adform.net", "pubblicita"),
            ("bidswitch.net", "pubblicita"),
            ("33across.com", "pubblicita"),
            ("sharethrough.com", "pubblicita"),
            ("triplelift.com", "pubblicita"),
            // SSP/demand rilevati su Nerdle (Longitude Ads: Prebid+GAM).
            // Nomi verificati: Rich Audience è richaudience.com
            // (senza trattino); Conversant è oggi Epsilon, ma
            // conversantmedia.com resta il dominio ads.txt/SSP.
            ("gumgum.com", "pubblicita"),
            ("kargo.com", "pubblicita"),
            ("insticator.com", "pubblicita"),
            ("richaudience.com", "pubblicita"),
            ("conversantmedia.com", "pubblicita"),
            ("epsilon.com", "pubblicita"),
            // Amazon Publisher Services: solo l'host aps, mai amazon.com.
            ("aps.amazon.com", "pubblicita"),
            ("sovrn.com", "pubblicita"),
            ("lijit.com", "pubblicita"),
            ("media.net", "pubblicita"),
            ("indexww.com", "pubblicita"),
            ("adroll.com", "pubblicita"),
            ("quantcast.com", "pubblicita"),
            ("popads.net", "pubblicita"),
            ("popcash.net", "pubblicita"),
            ("propellerads.com", "pubblicita"),
            ("adsterra.com", "pubblicita"),
            ("exoclick.com", "pubblicita"),
            ("monetag.com", "pubblicita"),

            // --- Piattaforme ads gestite (managed ad platforms) ---
            // Queste caricano uno script wrapper/header-bidding che crea
            // slot con spazio riservato anti-CLS (min-height, sfondo
            // monocolore, sticky footer/sidebar, video flottante): se lo
            // script si carica e solo la domanda a valle viene bloccata,
            // restano riquadri vuoti monocolore nella pagina (caso reale:
            // Flagle con Raptive, segnalato in v3.3.0). Bloccare il
            // wrapper alla sorgente impedisce agli slot di nascere; gli
            // eventuali placeholder già nel markup li rimuove
            // protection.js. L'allowlist giochi/essenziali resta
            // prioritaria anche su questi domini.
            // Raptive (ex AdThrive / CafeMedia), fornitore di Flagle.
            ("raptive.com", "pubblicita"),
            ("adthrive.com", "pubblicita"),
            ("cafemedia.com", "pubblicita"),
            // Mediavine (+ Grow).
            ("mediavine.com", "pubblicita"),
            ("grow.me", "pubblicita"),
            // Ezoic (+ loader e CMP Gatekeeper).
            ("ezoic.com", "pubblicita"),
            ("ezoic.net", "pubblicita"),
            ("ezojs.com", "pubblicita"),
            ("ezodn.com", "pubblicita"),
            ("gatekeeperconsent.com", "consenso"),
            // Freestar (tag serviti da pub.network; FoodGuessr,
            // GuessTheHouse) + Blockthrough anti-adblock (btloader).
            ("freestar.com", "pubblicita"),
            ("pub.network", "pubblicita"),
            ("btloader.com", "pubblicita"),
            ("blockthrough.com", "pubblicita"),
            // Longitude Ads (Nerdle: Prebid+GAM, banner/modale/
            // interstitial pre-replay).
            ("longitudeads.com", "pubblicita"),
            // Playwire (Rankdle/Spotle/TimeGuessr; tag anche da
            // cdn.intergient.com, rilevato su Rankdle).
            ("playwire.com", "pubblicita"),
            ("intergient.com", "pubblicita"),
            ("venatus.com", "pubblicita"),
            ("nitropay.com", "pubblicita"),
            ("snigel.com", "pubblicita"),
            ("snigelweb.com", "pubblicita"),
            ("monumetric.com", "pubblicita"),
            ("publift.com", "pubblicita"),
            ("shemedia.com", "pubblicita"),
            ("adpushup.com", "pubblicita"),
            ("setupad.com", "pubblicita"),
            ("monetizemore.com", "pubblicita"),
            ("aditude.com", "pubblicita"),
            // Video/outstream spesso agganciati a queste piattaforme.
            ("primis.tech", "pubblicita"),
            ("cpmstar.com", "pubblicita"),

            // --- Pixel e pubblicità dei social ---
            ("connect.facebook.net", "tracciamento"),
            ("facebook.com", "tracciamento"),
            ("graph.facebook.com", "tracciamento"),
            ("analytics.tiktok.com", "tracciamento"),
            ("ads.tiktok.com", "pubblicita"),
            ("business-api.tiktok.com", "tracciamento"),
            ("tr.snapchat.com", "tracciamento"),
            ("sc-static.net", "tracciamento"),
            ("analytics.twitter.com", "tracciamento"),
            ("ads-twitter.com", "pubblicita"),
            ("static.ads-twitter.com", "pubblicita"),
            ("ads.linkedin.com", "pubblicita"),
            ("snap.licdn.com", "tracciamento"),
            ("bat.bing.com", "tracciamento"),
            ("ads.microsoft.com", "pubblicita"),

            // --- Misura, analytics e tracciamento comportamentale ---
            ("google-analytics.com", "tracciamento"),
            ("analytics.google.com", "tracciamento"),
            ("googletagmanager.com", "tracciamento"),
            ("hotjar.com", "tracciamento"),
            ("hotjar.io", "tracciamento"),
            ("mixpanel.com", "tracciamento"),
            ("mxpnl.com", "tracciamento"),
            ("amplitude.com", "tracciamento"),
            ("segment.com", "tracciamento"),
            ("segment.io", "tracciamento"),
            ("fullstory.com", "tracciamento"),
            ("clarity.ms", "tracciamento"),
            ("quantserve.com", "tracciamento"),
            ("scorecardresearch.com", "tracciamento"),
            ("heapanalytics.com", "tracciamento"),
            ("logrocket.com", "tracciamento"),
            ("logrocket.io", "tracciamento"),
            ("mouseflow.com", "tracciamento"),
            ("smartlook.com", "tracciamento"),
            ("crazyegg.com", "tracciamento"),
            ("chartbeat.com", "tracciamento"),
            ("parsely.com", "tracciamento"),
            ("mc.yandex.ru", "tracciamento"),
            ("newrelic.com", "telemetria"),
            ("nr-data.net", "telemetria"),
            // Sentry: segnalazione errori, non serve per giocare e invia
            // telemetria a terzi; si blocca l'ingestione. È fire-and-forget
            // nei siti, quindi il gioco continua a funzionare senza.
            ("ingest.sentry.io", "telemetria"),
            ("sentry.io", "telemetria"),

            // --- Notifiche push di terze parti (mai richieste) ---
            ("onesignal.com", "notifiche"),
            ("pushengage.com", "notifiche"),
            ("wonderpush.com", "notifiche"),
            ("pushwoosh.com", "notifiche"),
            ("webpushr.com", "notifiche"),

            // --- Piattaforme di consenso (banner cookie) ---
            // Bloccarne gli script impedisce a molti banner di nascere;
            // quelli che nascono comunque li gestisce protection.js
            // rifiutando o nascondendo, mai accettando.
            ("onetrust.com", "consenso"),
            ("cookielaw.org", "consenso"),
            ("cookiebot.com", "consenso"),
            ("didomi.io", "consenso"),
            ("privacy-center.org", "consenso"),
            ("trustarc.com", "consenso"),
            ("iubenda.com", "consenso"),
            ("usercentrics.eu", "consenso"),
            ("usercentrics.com", "consenso"),
            ("sp-prod.net", "consenso"),
            ("sourcepoint.com", "consenso"),
            ("consensu.org", "consenso"),
            ("cookieyes.com", "consenso"),
            ("cdn-cookieyes.com", "consenso"),
            ("osano.com", "consenso"),
            ("consentmanager.net", "consenso"),
            ("axept.io", "consenso"),
            ("termly.io", "consenso"),
        };

        // Domini bloccati (solo nomi, senza motivo), per il coordinatore.
        internal static readonly string[] BlockedDomains = ExtractDomains(Blocked);

        // Conteggi rapidi, utili per log e schermata crediti/protezione.
        internal static int BlockedDomainCount => Blocked.Length;
        internal static int AllowedHostCount => AllowedHosts.Length;
        internal static int GameHostCount => GameHosts.Length;

        // ------------------------------------------------------------------
        // True se l'host è un gioco o una risorsa essenziale consentita
        // (host esatto o suo sottodominio). Questi host non si bloccano mai.
        // ------------------------------------------------------------------
        internal static bool IsGameOrEssentialHost(string host)
        {
            string h = NormalizeHost(host);
            if (h.Length == 0) return false;
            return MatchesAny(h, AllowedHosts);
        }

        // True se l'host è uno dei siti gioco (navigazione consentita).
        internal static bool IsGameHost(string host)
        {
            string h = NormalizeHost(host);
            if (h.Length == 0) return false;
            return MatchesAny(h, GameHosts);
        }

        // ------------------------------------------------------------------
        // True se l'URL va bloccato a livello di rete.
        // reason spiega perché ("pubblicita", "tracciamento", "consenso",
        // "notifiche", "telemetria") ed è vuoto se non bloccato.
        // URL non http/https/ws/wss (data:, blob:, about:) non si bloccano:
        // sono contenuti generati dalla pagina stessa.
        // ------------------------------------------------------------------
        internal static bool IsBlockedUrl(string url, out string reason)
        {
            reason = string.Empty;
            if (string.IsNullOrWhiteSpace(url)) return false;

            Uri? uri;
            if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out uri)) return false;

            string scheme = uri.Scheme.ToLowerInvariant();
            if (scheme != "http" && scheme != "https" && scheme != "ws" && scheme != "wss")
                return false;

            string host = NormalizeHost(uri.Host);
            if (host.Length == 0) return false;

            // L'allowlist vince sempre: giochi ed essenziali mai bloccati.
            if (MatchesAny(host, AllowedHosts)) return false;

            // Regole sul percorso per host Google generici: la ricerca e le
            // mappe non ci servono, ma i percorsi pubblicitari sì da bloccare
            // anche quando arrivano da www.google.com.
            if ((host == "www.google.com" || host == "google.com") && IsGoogleAdPath(uri.AbsolutePath))
            {
                reason = "pubblicita";
                return true;
            }

            for (int i = 0; i < Blocked.Length; i++)
            {
                if (HostMatchesDomain(host, Blocked[i].Domain))
                {
                    reason = Blocked[i].Reason;
                    return true;
                }
            }

            return false;
        }

        // Come IsBlockedUrl, ma partendo dal solo host.
        internal static bool IsBlockedHost(string host, out string reason)
        {
            reason = string.Empty;
            string h = NormalizeHost(host);
            if (h.Length == 0) return false;
            if (MatchesAny(h, AllowedHosts)) return false;

            for (int i = 0; i < Blocked.Length; i++)
            {
                if (HostMatchesDomain(h, Blocked[i].Domain))
                {
                    reason = Blocked[i].Reason;
                    return true;
                }
            }
            return false;
        }

        // ------------------------------------------------------------------
        // True se è consentito NAVIGARE verso questo URL (pagina principale,
        // popup, nuove finestre): solo i siti gioco, il guscio locale e
        // about:blank. Le risorse essenziali (font, mappe, CDN) si caricano
        // come sotto-risorse ma non sono destinazioni di navigazione.
        // Così i popup pubblicitari e i link esterni non aprono nulla.
        // ------------------------------------------------------------------
        internal static bool IsAllowedNavigation(string url)
        {
            if (string.IsNullOrWhiteSpace(url)) return false;
            string u = url.Trim();
            if (string.Equals(u, "about:blank", StringComparison.OrdinalIgnoreCase)) return true;

            Uri? uri;
            if (!Uri.TryCreate(u, UriKind.Absolute, out uri)) return false;

            string scheme = uri.Scheme.ToLowerInvariant();
            if (scheme != "http" && scheme != "https") return false;

            string host = NormalizeHost(uri.Host);
            if (host == "filiquiz.local") return true;
            return MatchesAny(host, GameHosts);
        }

        // ------------------------------------------------------------------
        // Aiuti interni
        // ------------------------------------------------------------------

        // Minuscolo, senza punto finale, senza porta né parentesi IPv6.
        private static string NormalizeHost(string host)
        {
            if (string.IsNullOrWhiteSpace(host)) return string.Empty;
            string h = host.Trim().ToLowerInvariant();
            int slash = h.IndexOf('/');
            if (slash >= 0) h = h.Substring(0, slash);
            if (h.StartsWith("[", StringComparison.Ordinal))
            {
                int close = h.IndexOf(']');
                if (close > 0) h = h.Substring(1, close - 1);
            }
            else
            {
                int colon = h.IndexOf(':');
                if (colon >= 0) h = h.Substring(0, colon);
            }
            if (h.EndsWith(".", StringComparison.Ordinal)) h = h.Substring(0, h.Length - 1);
            return h;
        }

        // Vero solo per dominio esatto o vero sottodominio:
        // "a.doubleclick.net" sì, "notdoubleclick.net" no,
        // "doubleclick.net.evil.example" no.
        private static bool HostMatchesDomain(string host, string domain)
        {
            if (host.Length == 0 || domain.Length == 0) return false;
            if (string.Equals(host, domain, StringComparison.Ordinal)) return true;
            return host.EndsWith("." + domain, StringComparison.Ordinal);
        }

        private static bool MatchesAny(string host, string[] domains)
        {
            for (int i = 0; i < domains.Length; i++)
            {
                if (HostMatchesDomain(host, domains[i])) return true;
            }
            return false;
        }

        private static bool IsGoogleAdPath(string path)
        {
            if (string.IsNullOrEmpty(path)) return false;
            string p = path.ToLowerInvariant();
            return p.StartsWith("/pagead", StringComparison.Ordinal)
                || p.StartsWith("/aclk", StringComparison.Ordinal)
                || p.StartsWith("/ads/", StringComparison.Ordinal)
                || p.StartsWith("/adservice", StringComparison.Ordinal);
        }

        private static string[] Concat(string[] a, string[] b)
        {
            var list = new List<string>(a.Length + b.Length);
            list.AddRange(a);
            list.AddRange(b);
            return list.ToArray();
        }

        private static string[] ExtractDomains((string Domain, string Reason)[] entries)
        {
            var domains = new string[entries.Length];
            for (int i = 0; i < entries.Length; i++) domains[i] = entries[i].Domain;
            return domains;
        }
    }
}

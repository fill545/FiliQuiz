# FiliQuiz

App Windows con i 23 daily quiz scelti da Filippo, **quelli veri**:
toccando una carta, il gioco si apre dentro FiliQuiz dal suo sito
sorgente (i link della raccolta
[ed0.it/quizzesarchive](https://www.ed0.it/quizzesarchive/)), come un
tutt'uno con la home, le categorie e la ricerca dell'app.

Angle, CronoNews, Daily Feud, Dialed Color, Dialed Color-Toon, Dialed
Sound, Dialed Time, Flagle, Food Guesser, Guess the House, Highguessr,
JetLagged, La Frase Fortunata, Nerdle, Parola Chiave, Quordle, Rankdle,
Size It Up, Spotle, Timdle, TimeGuessr, TotoQuiz, Wordle.

- **Niente repliche**: contenuti, sfide del giorno e casualità sono
  quelli veri dei siti sorgente. Serve **internet** per giocare.
- Italiano di default dove il sito lo offre (URL italiani per
  Quordle e TimeGuessr, giochi ed0 e Wordle già italiani,
  Accept-Language it-IT); dove non esiste resta la lingua del sito.
- **Protezione attiva**: banner cookie rifiutati in automatico (mai
  accettati), cookie di terze parti e traccianti bloccati, notifiche
  dei siti sempre negate in silenzio, pubblicità e popup fermati
  prima di caricarsi e contenitori rimossi con gli spazi richiusi,
  senza riquadri vuoti dentro i giochi. Restano solo cookie e dati essenziali dei
  giochi nel profilo locale (`%LocalAppData%\FiliQuiz`), così serie
  e risultati daily sopravvivono a chiusure e aggiornamenti. Il
  contatore degli elementi bloccati è nella barra del gioco e nel
  foglio Protezione della home.
- Flat design premium (3.6.0): verde profondo e ambra, superfici
  calde, sidebar scura, card tinte per categoria con avatar
  circolare vero + nome, home essenziale senza conteggi, menu
  categorie con indicatore liquido, animazioni fluide ad espansione
  sui controlli e sulle transizioni.
  Icona app verde scuro con FQ bianco e punto ambra (niente blu),
  stessa in finestra, installer e barra delle applicazioni.
- Barra superiore: torna ai giochi, ricarica, schermo intero
  (F11), apri nel browser. Caricamento con fasi, errori in italiano
  con Riprova, nuove finestre e download gestiti dentro l'app,
  zoom per sito con Ctrl + / − / 0.
- **Aggiornamento in app** da GitHub Releases di questo repository
  (vedi `AGGIORNAMENTI.md`): controllo subito all'apertura, popup
  «Nuova versione disponibile» solo se c'è una versione nuova,
  download con percentuale, installazione e riavvio automatici.

## Struttura

- `app.html` — home flat: categorie, ricerca, lista dei 23 giochi
  con avatar circolare ufficiale (`assets/avatars/`).
- `bar.html` — barra superiore della vista gioco.
- `error.html` — schermata d'errore/caricamento fallito in italiano.
- `windows/` — wrapper WinForms + WebView2, installer Velopack,
  aggiornamento automatico (`UpdateService.cs`).
- `tools/build-windows.sh` — build Windows x64 da Linux/macOS.
- `windows/Protection.cs` + `windows/protection.js` — blocchi di
  rete e in pagina (cookie, notifiche, pubblicità, traccianti).
- `tools/verify-v36.js` — verifica headless del guscio e screenshot.
- `tools/verify-protection.js` — verifica dei blocchi e del collasso spazi (292 controlli).

## Ricostruire

```bash
cd ~/workspace/filiquiz
bash tools/build-windows.sh ~/workspace/filiquiz/app.html 3.6.0
node tools/verify-v36.js
node tools/verify-protection.js
```

Artefatti in `windows/dist/`: `FiliQuiz-win-Setup.exe` (installer
per-utente, collegamenti Desktop + menu Start) e
`FiliQuiz-win-Portable.zip`.

## Download

Dalla pagina **Releases**: `FiliQuiz-win-Setup.exe` oppure
`FiliQuiz-win-Portable.zip` (estrai e avvia). Gli aggiornamenti
arrivano in app.

Requisiti: Windows 10/11 x64, connessione internet per giocare,
runtime WebView2 (di serie su Windows 11); .NET non serve
(self-contained). L'eseguibile non è firmato: SmartScreen può
chiedere conferma al primo avvio.

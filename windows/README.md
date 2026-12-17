# FiliQuiz — packaging Windows (v3)

Wrapper Windows x64: **WinForms + WebView2**, compilato da Linux con
.NET SDK portatile, installer **Velopack** (come FILIDESK),
aggiornamento in app da GitHub Releases fill545/FiliQuiz
(`../AGGIORNAMENTI.md`, `UpdateService.cs`).

Dalla 3.0.0 i giochi sono i **veri siti sorgente** aperti dentro la
finestra dell'app: la home locale (`app.html`, con `bar.html` ed
`error.html` e le 23 avatar ufficiali in `assets/avatars/`) sta nella cartella
`app/` accanto all'eseguibile ed è servita da host virtuale
`https://filiquiz.local/`; toccando una carta il wrapper naviga la
vista gioco all'URL vero del sito. Serve internet per giocare.

## Ricompilare

```bash
cd ~/workspace/filiquiz
bash tools/build-windows.sh ~/workspace/filiquiz/app.html 3.5.0
node tools/verify-v35.js
node tools/verify-protection.js   # verifica headless del guscio + screenshot
```

Artefatti in `windows/dist/`: `FiliQuiz-win-Setup.exe`,
`FiliQuiz-win-Portable.zip`, pacchetto/feed Velopack e delta dalla
versione precedente presente in `dist/`. La prima build scarica SDK
.NET 8 portatile + NuGet in `tools/.cache/` (~1,8 GB, cancellabile).
Non usare `dotnet-install.sh` in questa VM (muore in estrazione).

## Wrapper (`Program.cs`)

- Tre WebView2 sullo stesso profilo persistente
  `%LocalAppData%\FiliQuiz\WebView2`: barra superiore (56px), home,
  gioco. La home resta viva sotto la vista gioco; cookie/localStorage
  dei siti veri restano tra avvii e aggiornamenti.
- Caricamento a fasi nella barra («Connessione a…», «Caricamento del
  gioco…»), errore in italiano con Riprova (`error.html`), nuove
  finestre navigate dentro l'app, download in Cartella Download,
  permessi concessi solo ad autoplay/clipboard, zoom per sito
  (Ctrl +/−/0) ricordato, F11 schermo intero, F5 ricarica,
  Alt+← torna ai giochi.
- Una sola istanza (mutex), finestra/stato ricordati in `window.txt`,
  log leggero in `log.txt`, `VelopackApp.Build().Run()` prima riga.
- Lingua WebView2 it-IT; autoplay consentito per Dialed Sound.

## Requisiti e limiti

- Windows 10/11 x64; .NET non serve (self-contained). Serve il runtime
  WebView2 (di serie su Windows 11): se manca, messaggio in italiano.
- Eseguibile non firmato: SmartScreen probabile al primo avvio.
- Dimensioni v3.0.0 (16/12/2026): Setup ~76 MB, portable ~68 MB
- v3.6.1 (17/12/2026): solo icone — refresh automatico di scorciatoie Desktop/Start/barra applicazioni, stub di avvio e cache Explorer con icona verde versionata; resto invariato.
- v3.6.0 (17/12/2026): design più premium (sidebar verde profondo, superfici calde, card tinte per categoria, niente blu nel guscio), rimossa la barra di progresso del giorno con conteggio e spunta «oggi».
- v3.5.1 (17/12/2026): giocabilità reale verificata con interazione su tutti e 23 i giochi; protection.js non rimuove più nodi dal DOM (collasso reversibile con auto-guarigione, prima scansione dopo idratazione, velo anti-adblock vuoto neutralizzato): corretti Spotle, Angle, Rankdle, Food Guesser.
- v3.5.0 (17/12/2026): home essenziale rifinita, icona verde
  scuro FQ con punto ambra (niente blu) in exe/finestra/installer/
  barra delle applicazioni (AppUserModelID stabile), verifica
  completa dei 23 giochi; pubblicità rimossa dal DOM con collasso
  dei contenitori e degli spazi riservati (niente riquadri vuoti),
  cookie/notifiche bloccati (`Protection.cs`, `protection.js`).
  (v2: 133/125 MB; il resto è il runtime .NET self-contained).
- Non verificabile da Linux: avvio/installazione reali, caricamento
  dei siti dentro WebView2, aggiornamento end-to-end. Serve la prova
  sul PC di Filippo.

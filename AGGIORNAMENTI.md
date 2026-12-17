# FiliQuiz — aggiornamenti automatici in app

Come FILIDESK: niente reinstallazioni a mano. All'apertura FiliQuiz
controlla subito GitHub Releases del repository dedicato
**fill545/FiliQuiz** (mai il repository FILIDESK):

- se c'è una versione nuova compare il popup **Nuova versione X.Y.Z**
  con **Aggiorna ora / Più tardi**;
- **Aggiorna ora** scarica il pacchetto (delta quando possibile),
  installa e riavvia l'app da sola;
- statistiche della home, cookie e progressi dei giochi stanno nel
  profilo WebView2 in `%LocalAppData%\FiliQuiz` e sopravvivono
  all'aggiornamento;
- se l'app è già aggiornata non compare nessun popup;
- offline o GitHub irraggiungibile: nessun blocco, l'errore finisce
  solo in `%LocalAppData%\FiliQuiz\log.txt` (i giochi veri però
  richiedono internet per caricarsi).

La **2.0.0 non si autoaggiorna** (non aveva il controllo): la prima
versione con l'aggiornamento va installata una volta a mano col
Setup, poi tutte le successive arrivano in app. Anche la copia
portable Velopack riceve gli aggiornamenti.

## Pubblicare una nuova versione

1. Aggiorna la versione in `windows/FiliQuiz.csproj` e
   `release-version.txt` (la home mostra la versione dal guscio:
   aggiorna anche il testo in `app.html` se presente).
2. Push su `main` (il workflow parte da solo quando cambia
   `release-version.txt`), oppure crea un tag `vX.Y.Z`.
3. GitHub Actions (`.github/workflows/filiquiz-release.yml`) compila
   su Windows il guscio leggero (home/barra/errore + 23 avatar ufficiali),
   crea il pacchetto Velopack con delta dalla release precedente e
   pubblica la Release con Setup, portable e feed.
4. Chi ha FiliQuiz installata riceve il popup alla prossima apertura.

## Note

- Dalla 3.0.0 i giochi sono i **veri siti sorgente** aperti dentro
  l'app: nel repository e nel pacchetto non ci sono più moduli gioco
  ricreati né le 630 foto della v2, solo le 23 avatar ufficiali della home
  (foto con licenza libera, crediti in app).
- Dalla 3.2.0 flat design, avatar veri e protezione attiva; dalla
  3.4.0 home essenziale e pubblicità rimossa con collasso dei
  contenitori/spazi riservati, senza riquadri vuoti. Dalla 3.5.0
  icona verde (niente blu) anche in barra delle applicazioni e
  verifica completa dei 23 giochi. Restano solo i dati essenziali
  dei giochi.
- Il Setup non è firmato: SmartScreen può chiedere conferma al primo
  avvio (Ulteriori informazioni → Esegui comunque).
- Serve il runtime Microsoft Edge WebView2 (di serie su Windows 11);
  .NET non serve, la build è self-contained.
- Prove locali del popup senza rete: variabile d'ambiente
  `FILIQUIZ_SIMULATE_UPDATE=3.5.0`; feed di prova locale con
  `FILIQUIZ_UPDATE_FEED=<cartella o URL del feed Velopack>`.

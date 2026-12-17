using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Velopack;

namespace FiliQuiz;

// FiliQuiz v3.3 — wrapper Windows (flat design, avatar veri dei giochi) (WinForms + WebView2).
// Il guscio (home, barra superiore, pagina d'errore) sta nella cartella
// "app" accanto all'eseguibile e viene servito da un host virtuale
// stabile (https://filiquiz.local). I 23 giochi NON sono ricreati:
// toccando una carta, la vista gioco naviga al VERO sito sorgente
// (link della raccolta ed0.it/quizzesarchive) dentro la finestra,
// come un tutt'uno. Serve internet per giocare.
// Profilo WebView2 persistente in %LocalAppData%\FiliQuiz: cookie e
// localStorage essenziali dei giochi (progressi e serie daily) restano
// tra avvii e aggiornamenti. Protezione attiva: banner cookie rifiutati
// in automatico (mai accettati), cookie di terze parti e traccianti
// bloccati, notifiche sempre negate in silenzio, pubblicita' e popup
// pubblicitari fermati prima di caricarsi (Protection.cs/protection.js).
// Aggiornamento in app da GitHub Releases
// (fill545/FiliQuiz), mai bloccante.
internal static class Program
{
    private const string VirtualHost = "filiquiz.local";
    internal const string HomeUrl = "https://" + VirtualHost + "/app.html";
    internal const string BarUrl = "https://" + VirtualHost + "/bar.html";
    internal const string ErrorUrl = "https://" + VirtualHost + "/error.html";

    private static string DataDir => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FiliQuiz");
    private static string BundledAppDir => Path.Combine(AppContext.BaseDirectory, "app");
    private static string ExtractedAppDir => Path.Combine(DataDir, "app");
    internal static string AppDir => File.Exists(Path.Combine(BundledAppDir, "app.html"))
        ? BundledAppDir
        : ExtractedAppDir;
    private static string LogPath => Path.Combine(DataDir, "log.txt");

    [STAThread]
    private static void Main()
    {
        // Deve essere la prima riga: gestisce gli hook dell'installer
        // Velopack (installazione, aggiornamento, disinstallazione).
        VelopackApp.Build()
            .SetAppUserModelId("FilippoGirolami.FiliQuiz")
            .OnAfterInstallFastCallback(_ => IconRefresh.Run())
            .OnAfterUpdateFastCallback(_ => IconRefresh.Run())
            .OnFirstRun(_ => IconRefresh.Run())
            .Run();

        // Identita' stabile per la barra delle applicazioni: Windows
        // raggruppa e aggiune l'app con la sua icona (exe + finestra),
        // anche dopo gli aggiornamenti Velopack.
        try { SetCurrentProcessExplicitAppUserModelID("FilippoGirolami.FiliQuiz"); }
        catch { /* senza AppUserModelID l'app parte comunque */ }

        Directory.CreateDirectory(DataDir);
        Log("Avvio FiliQuiz " + Assembly.GetExecutingAssembly().GetName().Version);

        using var mutex = new Mutex(true, @"Local\FiliQuiz.SingleInstance", out bool isNew);
        if (!isNew)
        {
            Log("Istanza gia' in esecuzione: esco.");
            return;
        }

        // Icone: una volta per versione, in parallelo (scorciatoie, barra
        // applicazioni, stub, cache Explorer). Non blocca mai l'avvio.
        IconRefresh.RunOncePerVersion();

        // Controllo aggiornamenti subito, in parallelo all'interfaccia.
        UpdateService.BeginCheck();

        ApplicationConfiguration.Initialize();

        try
        {
            if (!File.Exists(Path.Combine(BundledAppDir, "app.html")))
                ExtractAppHtml();
            Log("Cartella app: " + AppDir);
        }
        catch (Exception ex)
        {
            Log("Errore preparazione file app: " + ex);
            MessageBox.Show(
                "FiliQuiz non riesce a preparare i suoi file in:\n" + AppDir +
                "\n\nDettagli nel registro:\n" + LogPath,
                "FiliQuiz", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }

        Application.Run(new MainForm());
        Log("Chiusura.");
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern int SetCurrentProcessExplicitAppUserModelID(string appID);

    private static void ExtractAppHtml()
    {
        Directory.CreateDirectory(ExtractedAppDir);
        string dest = Path.Combine(ExtractedAppDir, "app.html");
        using Stream src = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.html")
            ?? throw new InvalidOperationException("Risorsa app.html non trovata nell'eseguibile.");
        using var ms = new MemoryStream();
        src.CopyTo(ms);
        byte[] bytes = ms.ToArray();
        bool upToDate = File.Exists(dest)
            && new FileInfo(dest).Length == bytes.LongLength
            && SHA256.HashData(File.ReadAllBytes(dest)).SequenceEqual(SHA256.HashData(bytes));
        if (!upToDate)
        {
            string tmp = dest + ".tmp";
            File.WriteAllBytes(tmp, bytes);
            File.Move(tmp, dest, overwrite: true);
            Log($"app.html estratta ({bytes.Length} byte) in {dest}");
        }
    }

    internal static void Log(string message)
    {
        try
        {
            if (File.Exists(LogPath) && new FileInfo(LogPath).Length > 256 * 1024)
                File.Delete(LogPath);
            File.AppendAllText(LogPath,
                $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {message}{Environment.NewLine}");
        }
        catch
        {
            // Il registro non deve mai bloccare l'app.
        }
    }

    private sealed class MainForm : Form
    {
        private readonly TableLayoutPanel _layout = new()
        {
            Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 2,
            Margin = Padding.Empty, Padding = Padding.Empty,
        };
        private readonly Panel _content = new() { Dock = DockStyle.Fill, Margin = Padding.Empty };
        private readonly WebView2 _bar = new() { Dock = DockStyle.Fill, Margin = Padding.Empty };
        private readonly WebView2 _home = new() { Dock = DockStyle.Fill, Margin = Padding.Empty };
        private readonly WebView2 _game = new() { Dock = DockStyle.Fill, Margin = Padding.Empty, Visible = false };
        private readonly System.Windows.Forms.Timer _phaseTimer = new() { Interval = 2600 };

        private string _gameName = "";
        private string _gameUrl = "";
        private bool _inGame;
        private bool _barReady;
        private int _phase;
        private bool _fullscreen;
        private FormBorderStyle _prevBorder;
        private FormWindowState _prevState;
        private Rectangle _prevBounds;
        private readonly Dictionary<string, double> _zoom = new();
        private int _blockedCount;
        private bool _blockedDirty;
        private readonly System.Windows.Forms.Timer _blockedTimer = new() { Interval = 600 };

        public MainForm()
        {
            Text = "FiliQuiz";
            BackColor = Color.FromArgb(245, 245, 247);
            MinimumSize = new Size(900, 620);
            Size = new Size(1280, 840);
            StartPosition = FormStartPosition.CenterScreen;
            try
            {
                using Stream? iconStream = Assembly.GetExecutingAssembly()
                    .GetManifestResourceStream("icon.ico");
                Icon = iconStream != null
                    ? new Icon(iconStream)
                    : Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch { /* icona di sistema: non e' un problema */ }
            RestoreWindowState();
            LoadZoom();

            _layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 0));
            _layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            _layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            _content.Controls.Add(_game);
            _content.Controls.Add(_home);
            _layout.Controls.Add(_bar, 0, 0);
            _layout.Controls.Add(_content, 0, 1);
            Controls.Add(_layout);

            _phaseTimer.Tick += (_, _) => AdvancePhase();
            _blockedTimer.Tick += (_, _) => FlushBlockedCount();
            Load += async (_, _) => await InitWebViewAsync();
            Shown += async (_, _) => await UpdateService.CheckOnStartupAsync(this, () =>
            {
                SaveWindowState();
                _bar.Dispose(); _home.Dispose(); _game.Dispose();
            });
            FormClosing += (_, _) => SaveWindowState();
        }

        private async Task InitWebViewAsync()
        {
            try
            {
                string userData = Path.Combine(DataDir, "WebView2");
                var options = new CoreWebView2EnvironmentOptions
                {
                    Language = "it-IT",
                    AdditionalBrowserArguments = "--lang=it-IT --autoplay-policy=no-user-gesture-required --block-third-party-cookies",
                };
                var env = await CoreWebView2Environment.CreateAsync(null, userData, options);
                await _bar.EnsureCoreWebView2Async(env);
                await _home.EnsureCoreWebView2Async(env);
                await _game.EnsureCoreWebView2Async(env);

                foreach (WebView2 view in new[] { _bar, _home, _game })
                {
                    CoreWebView2 core = view.CoreWebView2;
                    core.SetVirtualHostNameToFolderMapping(
                        VirtualHost, AppDir, CoreWebView2HostResourceAccessKind.Allow);
                    CoreWebView2Settings s = core.Settings;
                    s.IsStatusBarEnabled = false;
                    s.AreDevToolsEnabled = false;
                    s.IsZoomControlEnabled = false;
                    s.AreBrowserAcceleratorKeysEnabled = true;
                    s.IsSwipeNavigationEnabled = false;
                    view.DefaultBackgroundColor = BackColor;
                    view.KeyDown += OnViewKeyDown;
                    core.ProcessFailed += OnProcessFailed;
                }
                _bar.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                _home.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                _game.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;

                // Guscio locale: la home non naviga fuori, parla con l'host.
                _home.CoreWebView2.NavigationStarting += (_, e) =>
                {
                    if (!e.Uri.StartsWith("https://" + VirtualHost + "/", StringComparison.OrdinalIgnoreCase))
                    {
                        e.Cancel = true;
                        Log("Navigazione home bloccata: " + e.Uri);
                    }
                };
                _home.CoreWebView2.WebMessageReceived += (_, e) => OnShellMessage(e.WebMessageAsJson);
                _bar.CoreWebView2.WebMessageReceived += (_, e) => OnShellMessage(e.WebMessageAsJson);
                _bar.CoreWebView2.NavigationCompleted += (_, e) =>
                {
                    if (e.IsSuccess) _barReady = true;
                };

                // Vista gioco: il vero sito sorgente, tutto dentro l'app.
                CoreWebView2 game = _game.CoreWebView2;
                game.NavigationStarting += OnGameNavigationStarting;
                game.NavigationCompleted += OnGameNavigationCompleted;

                // Protezione: pubblicita' e traccianti fermati prima di
                // caricarsi. I domini dei giochi e le risorse essenziali
                // non vengono mai bloccati (allowlist in Protection.cs).
                game.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
                game.WebResourceRequested += (_, e) =>
                {
                    string uri = e.Request.Uri;
                    if (uri.StartsWith("https://" + VirtualHost + "/", StringComparison.OrdinalIgnoreCase))
                        return;
                    if (Protection.IsBlockedUrl(uri, out string reason))
                    {
                        e.Response = env.CreateWebResourceResponse(
                            new MemoryStream(), 204, "No Content",
                            "Content-Type: text/plain\r\nCache-Control: no-store");
                        CountBlocked(reason);
                    }
                };
                // Script di protezione nelle pagine gioco: banner cookie
                // rifiutati (mai accettati), notifiche negate, contenitori
                // pubblicitari nascosti. Solo vista gioco, mai guscio locale.
                try
                {
                    using Stream? scriptStream = Assembly.GetExecutingAssembly()
                        .GetManifestResourceStream("protection.js");
                    if (scriptStream != null)
                    {
                        using var reader = new StreamReader(scriptStream);
                        await game.AddScriptToExecuteOnDocumentCreatedAsync(
                            await reader.ReadToEndAsync());
                        Log("Protezione attiva: banner cookie, notifiche, pubblicita'");
                    }
                }
                catch (Exception ex)
                {
                    Log("Script di protezione non iniettato: " + ex.Message);
                }
                _ = CleanBlockedCookiesAsync(game);

                game.NewWindowRequested += (_, e) =>
                {
                    // Mai finestre Windows grezze ne' popup pubblicitari:
                    // dentro l'app solo i siti dei giochi e gli essenziali.
                    e.Handled = true;
                    if (Protection.IsAllowedNavigation(e.Uri))
                    {
                        Log("Nuova finestra reindirizzata in app: " + e.Uri);
                        game.Navigate(e.Uri);
                    }
                    else
                    {
                        Log("Popup bloccato: " + e.Uri);
                        CountBlocked("popup");
                        BarScript($"window.filiquizBar && filiquizBar.toast({Js("Popup bloccato")})");
                    }
                };
                game.PermissionRequested += (_, e) =>
                {
                    // Notifiche e permessi non necessari: sempre negati in
                    // silenzio. Solo autoplay (Dialed Sound) e clipboard.
                    bool allow = e.PermissionKind is CoreWebView2PermissionKind.Autoplay
                        or CoreWebView2PermissionKind.ClipboardRead;
                    e.State = allow
                        ? CoreWebView2PermissionState.Allow
                        : CoreWebView2PermissionState.Deny;
                    if (!allow)
                    {
                        Log("Permesso negato in silenzio: " + e.PermissionKind);
                        if (e.PermissionKind == CoreWebView2PermissionKind.Notifications)
                            CountBlocked("notifiche");
                    }
                };
                game.DownloadStarting += OnDownloadStarting;
                game.WebMessageReceived += (_, e) => OnGameMessage(e.WebMessageAsJson);

                _bar.CoreWebView2.Navigate(BarUrl);
                _home.CoreWebView2.Navigate(HomeUrl);
                Log("WebView2 pronto: home locale, giochi dai siti sorgente");
            }
            catch (Exception ex)
            {
                Log("Errore inizializzazione WebView2: " + ex);
                MessageBox.Show(
                    "Per funzionare, FiliQuiz ha bisogno del componente Microsoft " +
                    "Edge WebView2 Runtime, che su questo PC non risulta installato.\n\n" +
                    "Si installa gratuitamente dal sito Microsoft cercando " +
                    "\"WebView2 Runtime\" (installazione Evergreen), poi riapri FiliQuiz.\n\n" +
                    "Dettagli nel registro:\n" + LogPath,
                    "FiliQuiz", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                Close();
            }
        }

        // ---------- Messaggi dal guscio (home / barra / errore) ----------
        private void OnShellMessage(string json)
        {
            try
            {
                using JsonDocument doc = JsonDocument.Parse(json);
                JsonElement root = doc.RootElement;
                string type = root.TryGetProperty("type", out JsonElement t) ? t.GetString() ?? "" : "";
                switch (type)
                {
                    case "open-game":
                        OpenGame(
                            root.TryGetProperty("id", out JsonElement idEl) ? idEl.GetString() ?? "" : "",
                            root.GetProperty("name").GetString() ?? "Gioco",
                            root.GetProperty("category").GetString() ?? "",
                            root.GetProperty("url").GetString() ?? "");
                        break;
                    case "back": BackToGames(); break;
                    case "reload": if (_inGame) _game.CoreWebView2.Reload(); break;
                    case "retry": if (_inGame && _gameUrl.Length > 0) NavigateGame(_gameUrl); break;
                    case "fullscreen": ToggleFullscreen(); break;
                    case "external": OpenExternal(); break;
                }
            }
            catch (Exception ex)
            {
                Log("Messaggio guscio non valido: " + ex.Message);
            }
        }

        private void OpenGame(string id, string name, string category, string url)
        {
            if (!Uri.TryCreate(url, UriKind.Absolute, out Uri? uri) ||
                (uri.Scheme != "http" && uri.Scheme != "https"))
            {
                Log("URL gioco non valido: " + url);
                return;
            }
            _gameName = name;
            _gameUrl = url;
            _inGame = true;
            Text = name + " — FiliQuiz";
            _layout.RowStyles[0].Height = 64;
            _home.Visible = false;
            _game.Visible = true;
            _game.BringToFront();
            BarScript($"window.filiquizBar && filiquizBar.setGame({Js(name)}, {Js(category)}, {Js(uri.Host)}, {Js("assets/avatars/" + id + ".png")})");
            Log("Apro il vero sito di " + name + ": " + url);
            NavigateGame(url);
            _game.Focus();
        }

        private void NavigateGame(string url)
        {
            ApplyZoom(url);
            _game.CoreWebView2.Navigate(url);
        }

        private void BackToGames()
        {
            if (_fullscreen) ToggleFullscreen();
            _inGame = false;
            _phaseTimer.Stop();
            BarScript("window.filiquizBar && filiquizBar.setLoading(false)");
            _layout.RowStyles[0].Height = 0;
            _game.Visible = false;
            _home.Visible = true;
            _home.BringToFront();
            Text = "FiliQuiz";
            _home.Focus();
        }

        private void OpenExternal()
        {
            if (!_inGame || _gameUrl.Length == 0) return;
            try
            {
                Process.Start(new ProcessStartInfo(_gameUrl) { UseShellExecute = true });
                Log("Aperto nel browser esterno: " + _gameUrl);
            }
            catch (Exception ex)
            {
                Log("Apertura browser esterno non riuscita: " + ex.Message);
            }
        }

        // ---------- Caricamento a fasi / errori ----------
        private void OnGameNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (!_inGame) return;
            if (e.Uri.StartsWith("https://" + VirtualHost + "/", StringComparison.OrdinalIgnoreCase))
                return; // pagina d'errore locale
            if (!Protection.IsAllowedNavigation(e.Uri))
            {
                // Redirect pubblicitari e link esterni: la navigazione
                // resta dentro l'app, sui siti dei giochi.
                e.Cancel = true;
                bool blocked = Protection.IsBlockedUrl(e.Uri, out string reason);
                Log((blocked ? "Navigazione pubblicitaria bloccata: " : "Link esterno non aperto: ") + e.Uri);
                if (blocked) CountBlocked(reason);
                BarScript($"window.filiquizBar && filiquizBar.toast({Js(blocked ? "Pubblicità bloccata" : "Link esterno non aperto")})");
                return;
            }
            _phase = 0;
            string host = Uri.TryCreate(e.Uri, UriKind.Absolute, out Uri? uri) ? uri.Host : "";
            BarScript($"window.filiquizBar && filiquizBar.setLoading(true, {Js("Connessione a " + host + "…")})");
            _phaseTimer.Stop();
            _phaseTimer.Start();
        }

        private void AdvancePhase()
        {
            _phase++;
            string text = _phase switch
            {
                1 => "Caricamento del gioco…",
                2 => "Ancora un attimo…",
                _ => "Il sito ci sta mettendo un po'…",
            };
            BarScript($"window.filiquizBar && filiquizBar.setLoading(true, {Js(text)})");
            if (_phase >= 3) _phaseTimer.Stop();
        }

        private void OnGameNavigationCompleted(object? sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            _phaseTimer.Stop();
            BarScript("window.filiquizBar && filiquizBar.setLoading(false)");
            if (!_inGame) return;
            string uri = _game.CoreWebView2.Source ?? "";
            if (uri.StartsWith("https://" + VirtualHost + "/", StringComparison.OrdinalIgnoreCase))
                return;
            if (e.IsSuccess)
            {
                Log("Gioco caricato: " + uri);
                return;
            }
            Log($"Caricamento gioco non riuscito ({e.WebErrorStatus}): {uri}");
            _game.CoreWebView2.Navigate(
                ErrorUrl + "?game=" + Uri.EscapeDataString(_gameName));
        }

        private void OnProcessFailed(object? sender, CoreWebView2ProcessFailedEventArgs e)
        {
            Log("Processo WebView2 terminato: " + e.ProcessFailedKind);
            if (_inGame && e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
            {
                try
                {
                    _game.CoreWebView2.Navigate(
                        ErrorUrl + "?game=" + Uri.EscapeDataString(_gameName));
                }
                catch { /* vista non piu' valida: resta il registro */ }
            }
        }

        private void OnDownloadStarting(object? sender, CoreWebView2DownloadStartingEventArgs e)
        {
            try
            {
                string downloads = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
                Directory.CreateDirectory(downloads);
                string name = Path.GetFileName(e.ResultFilePath);
                if (string.IsNullOrWhiteSpace(name)) name = "download";
                string dest = Path.Combine(downloads, name);
                string stem = Path.GetFileNameWithoutExtension(name);
                string ext = Path.GetExtension(name);
                for (int i = 1; File.Exists(dest); i++)
                    dest = Path.Combine(downloads, $"{stem} ({i}){ext}");
                e.ResultFilePath = dest;
                e.Handled = true;
                Log("Download gestito in app: " + dest);
                BarScript($"window.filiquizBar && filiquizBar.toast({Js("Download avviato: " + Path.GetFileName(dest))})");
            }
            catch (Exception ex)
            {
                Log("Download non gestito: " + ex.Message);
            }
        }

        // ---------- Schermo intero / tastiera / zoom ----------
        private void ToggleFullscreen()
        {
            if (!_fullscreen)
            {
                _prevBorder = FormBorderStyle;
                _prevState = WindowState;
                _prevBounds = Bounds;
                FormBorderStyle = FormBorderStyle.None;
                WindowState = FormWindowState.Normal;
                Bounds = Screen.FromControl(this).Bounds;
                _layout.RowStyles[0].Height = 0;
                _fullscreen = true;
            }
            else
            {
                FormBorderStyle = _prevBorder;
                Bounds = _prevBounds;
                WindowState = _prevState;
                _layout.RowStyles[0].Height = _inGame ? 64 : 0;
                _fullscreen = false;
            }
        }

        private void OnViewKeyDown(object? sender, KeyEventArgs e)
        {
            bool ctrl = e.Control;
            bool alt = e.Alt;
            switch (e.KeyCode)
            {
                case Keys.F11:
                    e.Handled = true; e.SuppressKeyPress = true; ToggleFullscreen(); break;
                case Keys.Escape when _fullscreen:
                    e.Handled = true; e.SuppressKeyPress = true; ToggleFullscreen(); break;
                case Keys.F5 when _inGame:
                    e.Handled = true; e.SuppressKeyPress = true; _game.CoreWebView2.Reload(); break;
                case Keys.Left when alt && _inGame:
                    e.Handled = true; e.SuppressKeyPress = true; BackToGames(); break;
                case Keys.Oemplus when ctrl && _inGame:
                    e.Handled = true; e.SuppressKeyPress = true; ChangeZoom(+0.1); break;
                case Keys.OemMinus when ctrl && _inGame:
                    e.Handled = true; e.SuppressKeyPress = true; ChangeZoom(-0.1); break;
                case Keys.D0 when ctrl && _inGame:
                    e.Handled = true; e.SuppressKeyPress = true; SetZoom(1.0); break;
            }
        }

        private string ZoomPath => Path.Combine(DataDir, "zoom.txt");

        private void LoadZoom()
        {
            try
            {
                if (!File.Exists(ZoomPath)) return;
                foreach (string line in File.ReadAllLines(ZoomPath))
                {
                    string[] p = line.Split('=', 2);
                    if (p.Length == 2 && double.TryParse(p[1],
                        System.Globalization.NumberStyles.Float,
                        System.Globalization.CultureInfo.InvariantCulture, out double z))
                        _zoom[p[0].Trim()] = Math.Clamp(z, 0.4, 2.5);
                }
            }
            catch { /* zoom di default */ }
        }

        private void ApplyZoom(string url)
        {
            if (Uri.TryCreate(url, UriKind.Absolute, out Uri? uri) &&
                _zoom.TryGetValue(uri.Host, out double z))
                _game.ZoomFactor = z;
            else
                _game.ZoomFactor = 1.0;
        }

        private void ChangeZoom(double delta) => SetZoom(_game.ZoomFactor + delta);

        private void SetZoom(double zoom)
        {
            zoom = Math.Clamp(Math.Round(zoom, 2), 0.4, 2.5);
            _game.ZoomFactor = zoom;
            if (Uri.TryCreate(_gameUrl, UriKind.Absolute, out Uri? uri))
            {
                _zoom[uri.Host] = zoom;
                try
                {
                    File.WriteAllLines(ZoomPath, _zoom.Select(kv =>
                        kv.Key + "=" + kv.Value.ToString(
                            System.Globalization.CultureInfo.InvariantCulture)));
                }
                catch { /* non bloccare il gioco per lo zoom */ }
            }
            BarScript($"window.filiquizBar && filiquizBar.toast({Js("Zoom " + Math.Round(zoom * 100) + "%")})");
        }

        // ---------- Protezione: conteggi e pulizia cookie ----------
        private void CountBlocked(string reason)
        {
            _blockedCount++;
            _blockedDirty = true;
            if (!_blockedTimer.Enabled) _blockedTimer.Start();
        }

        private void FlushBlockedCount()
        {
            _blockedTimer.Stop();
            if (!_blockedDirty) return;
            _blockedDirty = false;
            BarScript($"window.filiquizBar && filiquizBar.setBlocked({_blockedCount})");
            try
            {
                _ = _home.CoreWebView2.ExecuteScriptAsync(
                    $"window.filiquizShell && filiquizShell.setBlocked({_blockedCount})");
            }
            catch { /* home non pronta: il contatore resta in barra */ }
        }

        private void OnGameMessage(string json)
        {
            try
            {
                using JsonDocument doc = JsonDocument.Parse(json);
                JsonElement root = doc.RootElement;
                string type = root.TryGetProperty("type", out JsonElement t)
                    ? t.GetString() ?? "" : "";
                if (type == "protection")
                {
                    int count = root.TryGetProperty("count", out JsonElement c) &&
                        c.TryGetInt32(out int n) ? Math.Clamp(n, 0, 50) : 1;
                    for (int i = 0; i < count; i++) CountBlocked("pagina");
                    return;
                }
            }
            catch { /* non e' un messaggio di protezione */ }
            OnShellMessage(json);
        }

        // Pulizia una tantum dei cookie gia' presenti di domini bloccati:
        // i cookie essenziali dei giochi restano (progressi e serie daily).
        private async Task CleanBlockedCookiesAsync(CoreWebView2 game)
        {
            try
            {
                var cookies = await game.CookieManager.GetCookiesAsync(null);
                int removed = 0;
                foreach (CoreWebView2Cookie cookie in cookies)
                {
                    string domain = cookie.Domain.TrimStart('.');
                    if (Protection.IsBlockedHost(domain, out _))
                    {
                        game.CookieManager.DeleteCookie(cookie);
                        removed++;
                    }
                }
                if (removed > 0)
                    Log($"Cookie traccianti rimossi dal profilo: {removed}");
            }
            catch (Exception ex)
            {
                Log("Pulizia cookie non riuscita: " + ex.Message);
            }
        }

        private void BarScript(string script)
        {
            if (!_barReady) return;
            try { _ = _bar.CoreWebView2.ExecuteScriptAsync(script); }
            catch { /* barra non pronta: il gioco continua */ }
        }

        private static string Js(string value) => JsonSerializer.Serialize(value);

        // ---------- Stato finestra ----------
        private string WindowStatePath => Path.Combine(DataDir, "window.txt");

        private void RestoreWindowState()
        {
            try
            {
                if (!File.Exists(WindowStatePath)) return;
                var values = File.ReadAllLines(WindowStatePath)
                    .Select(l => l.Split('=', 2))
                    .Where(p => p.Length == 2)
                    .ToDictionary(p => p[0].Trim(), p => p[1].Trim());
                int Get(string key, int fallback) =>
                    values.TryGetValue(key, out string? v) && int.TryParse(v, out int n) ? n : fallback;
                var bounds = new Rectangle(
                    Get("x", Left), Get("y", Top),
                    Math.Max(Get("w", Width), MinimumSize.Width),
                    Math.Max(Get("h", Height), MinimumSize.Height));
                if (Screen.AllScreens.Any(sc => sc.WorkingArea.IntersectsWith(bounds)))
                {
                    StartPosition = FormStartPosition.Manual;
                    Bounds = bounds;
                }
                if (Get("max", 0) == 1) WindowState = FormWindowState.Maximized;
            }
            catch (Exception ex)
            {
                Log("Stato finestra non ripristinato: " + ex.Message);
            }
        }

        private void SaveWindowState()
        {
            if (_fullscreen) return;
            try
            {
                Rectangle b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                File.WriteAllLines(WindowStatePath, new[]
                {
                    $"x={b.X}", $"y={b.Y}", $"w={b.Width}", $"h={b.Height}",
                    $"max={(WindowState == FormWindowState.Maximized ? 1 : 0)}",
                });
            }
            catch
            {
                // Non bloccare la chiusura per questo.
            }
        }
    }

    // Icona ovunque Windows la mostra (v3.6.1, solo icone).
    // Causa delle icone vecchie: scorciatoie e stub di avvio nascono alla
    // prima installazione (icona blu pre-3.5.0); gli aggiornamenti Velopack
    // sostituiscono solo la cartella "current", e Explorer tiene in cache
    // l'icona per percorso. Qui, a ogni installazione/aggiornamento e una
    // volta per versione all'avvio: icona .ico con nome versionato (cache
    // aggirata), scorciatoie Desktop/Start/barra applicazioni riscritte con
    // IconLocation esplicita e AppUserModelID coerente, icona incorporata
    // nello stub aggiornata, notifica alla shell. Nessun dato utente toccato.
    internal static class IconRefresh
    {
        private const string AppId = "FilippoGirolami.FiliQuiz";

        private static string Version =>
            Assembly.GetExecutingAssembly().GetName().Version is { } v
                ? $"{v.Major}.{v.Minor}.{v.Build}"
                : "0.0.0";

        private static string DataDir => Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FiliQuiz");

        public static void RunOncePerVersion()
        {
            try
            {
                string marker = Path.Combine(DataDir, $"icon-refresh-{Version}.done");
                if (File.Exists(marker)) return;
                var thread = new Thread(() =>
                {
                    try
                    {
                        Run();
                        Directory.CreateDirectory(DataDir);
                        File.WriteAllText(marker, DateTime.UtcNow.ToString("o"));
                    }
                    catch (Exception ex) { Program.Log("Refresh icone non riuscito: " + ex.Message); }
                });
                thread.SetApartmentState(ApartmentState.STA);
                thread.IsBackground = true;
                thread.Start();
            }
            catch { /* le icone non devono mai bloccare l'avvio */ }
        }

        public static void Run()
        {
            try
            {
                byte[]? iconBytes = ReadEmbeddedIcon();
                if (iconBytes == null || iconBytes.Length == 0) return;

                string exePath = Environment.ProcessPath ?? Application.ExecutablePath;
                string baseDir = AppContext.BaseDirectory.TrimEnd('\\');
                string root = baseDir;
                string? parent = Path.GetDirectoryName(baseDir);
                if (parent != null
                    && string.Equals(Path.GetFileName(baseDir), "current", StringComparison.OrdinalIgnoreCase)
                    && (File.Exists(Path.Combine(parent, "Update.exe"))
                        || File.Exists(Path.Combine(parent, "FiliQuiz.exe"))))
                {
                    root = parent;
                }

                string iconFile = Path.Combine(root, $"FiliQuiz-icon-{Version}.ico");
                try { WriteIfChanged(iconFile, iconBytes); }
                catch
                {
                    Directory.CreateDirectory(DataDir);
                    iconFile = Path.Combine(DataDir, $"FiliQuiz-icon-{Version}.ico");
                    WriteIfChanged(iconFile, iconBytes);
                }

                string? stub = null;
                string stubCandidate = Path.Combine(root, "FiliQuiz.exe");
                if (!string.Equals(stubCandidate, exePath, StringComparison.OrdinalIgnoreCase)
                    && File.Exists(stubCandidate))
                {
                    stub = stubCandidate;
                    try { UpdateStubIcon(stub, iconBytes); }
                    catch (Exception ex) { Program.Log("Icona stub non aggiornata: " + ex.Message); }
                }

                string target = stub ?? exePath;
                int updated = 0;
                foreach (string lnk in CandidateShortcuts())
                {
                    try
                    {
                        if (UpdateShortcut(lnk, target, root, iconFile)) updated++;
                    }
                    catch (Exception ex)
                    {
                        Program.Log($"Scorciatoia non aggiornata ({lnk}): {ex.Message}");
                    }
                }

                NotifyShell(target);
                NotifyShell(iconFile);
                SHChangeNotify(0x08000000 /* SHCNE_ASSOCCHANGED */, 0, IntPtr.Zero, IntPtr.Zero);
                Program.Log($"Refresh icone {Version}: icona {iconFile}, scorciatoie aggiornate {updated}.");
            }
            catch (Exception ex)
            {
                Program.Log("Refresh icone non riuscito: " + ex.Message);
            }
        }

        private static byte[]? ReadEmbeddedIcon()
        {
            using Stream? src = Assembly.GetExecutingAssembly().GetManifestResourceStream("icon.ico");
            if (src == null) return null;
            using var ms = new MemoryStream();
            src.CopyTo(ms);
            return ms.ToArray();
        }

        private static void WriteIfChanged(string path, byte[] bytes)
        {
            if (File.Exists(path) && File.ReadAllBytes(path).SequenceEqual(bytes)) return;
            string tmp = path + ".tmp";
            File.WriteAllBytes(tmp, bytes);
            File.Move(tmp, path, overwrite: true);
        }

        private static IEnumerable<string> CandidateShortcuts()
        {
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            string startMenu = Environment.GetFolderPath(Environment.SpecialFolder.StartMenu);
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            string[] known =
            {
                Path.Combine(desktop, "FiliQuiz.lnk"),
                Path.Combine(startMenu, "Programs", "FiliQuiz.lnk"),
                Path.Combine(startMenu, "FiliQuiz.lnk"),
            };
            foreach (string p in known)
                if (File.Exists(p) && seen.Add(p)) yield return p;

            // Icone gia' aggiunte alla barra delle applicazioni.
            string pinned = Path.Combine(appData,
                @"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar");
            if (Directory.Exists(pinned))
            {
                foreach (string p in Directory.GetFiles(pinned, "*.lnk"))
                    if (seen.Add(p)) yield return p;
            }
        }

        private static bool UpdateShortcut(string lnkPath, string target, string workDir, string iconFile)
        {
            var link = (IShellLinkW)new ShellLink();
            var persist = (IPersistFile)link;
            persist.Load(lnkPath, 0);
            var sb = new System.Text.StringBuilder(1024);
            link.GetPath(sb, sb.Capacity, IntPtr.Zero, 0);
            string oldTarget = sb.ToString();
            bool ours = oldTarget.IndexOf("FiliQuiz", StringComparison.OrdinalIgnoreCase) >= 0
                || string.Equals(Path.GetFileName(lnkPath), "FiliQuiz.lnk", StringComparison.OrdinalIgnoreCase);
            if (!ours) return false;

            link.SetPath(target);
            link.SetWorkingDirectory(workDir);
            link.SetIconLocation(iconFile, 0);
            link.SetDescription("FiliQuiz");
            try
            {
                var store = (IPropertyStore)link;
                var key = new PropertyKey
                {
                    FmtId = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), // PKEY_AppUserModel_ID
                    Pid = 5,
                };
                var value = new PropVariant { Vt = 31 /* VT_LPWSTR */, Ptr = Marshal.StringToCoTaskMemUni(AppId) };
                try
                {
                    store.SetValue(ref key, ref value);
                    store.Commit();
                }
                finally { Marshal.FreeCoTaskMem(value.Ptr); }
            }
            catch { /* AppUserModelID sulla scorciatoia: meglio averlo, non indispensabile */ }
            persist.Save(lnkPath, true);
            try { File.SetLastWriteTimeUtc(lnkPath, DateTime.UtcNow); } catch { }
            NotifyShell(lnkPath);
            Marshal.ReleaseComObject(link);
            return true;
        }

        // Sostituisce le risorse icona dello stub di avvio con quelle nuove,
        // lavorando su una copia temporanea validata prima della sostituzione.
        private static void UpdateStubIcon(string stubPath, byte[] icoBytes)
        {
            var entries = ParseIco(icoBytes);
            if (entries.Count == 0) return;
            string tmp = stubPath + ".icon-tmp";
            File.Copy(stubPath, tmp, overwrite: true);
            try
            {
                IntPtr handle = BeginUpdateResource(tmp, false);
                if (handle == IntPtr.Zero) throw new InvalidOperationException("BeginUpdateResource fallita");
                bool ok = true;
                try
                {
                    // Via le vecchie risorse icona, dentro le nuove (lingua neutra).
                    foreach ((int type, int id, int lang) in EnumerateIconResources(tmp))
                        ok &= UpdateResource(handle, (IntPtr)type, (IntPtr)id, (ushort)lang, null, 0);
                    for (int i = 0; i < entries.Count; i++)
                    {
                        byte[] data = entries[i].Data;
                        ok &= UpdateResource(handle, (IntPtr)3 /* RT_ICON */, (IntPtr)(i + 1), 0, data, (uint)data.Length);
                    }
                    byte[] group = BuildGroupIcon(entries);
                    ok &= UpdateResource(handle, (IntPtr)14 /* RT_GROUP_ICON */, (IntPtr)1, 0, group, (uint)group.Length);
                }
                finally
                {
                    if (!EndUpdateResource(handle, !ok)) ok = false;
                }
                if (!ok) throw new InvalidOperationException("UpdateResource fallita");

                // Validazione: la copia deve restare un PE con il gruppo icona.
                byte[] head = File.ReadAllBytes(tmp);
                if (head.Length < 1024 || head[0] != (byte)'M' || head[1] != (byte)'Z')
                    throw new InvalidOperationException("Stub temporaneo non valido");
                if (!HasIconGroup(tmp))
                    throw new InvalidOperationException("Gruppo icona assente nello stub temporaneo");

                string backup = Path.Combine(DataDir, "stub-backup.exe");
                Directory.CreateDirectory(DataDir);
                File.Replace(tmp, stubPath, backup, ignoreMetadataErrors: true);
                try { File.SetLastWriteTimeUtc(stubPath, DateTime.UtcNow); } catch { }
                NotifyShell(stubPath);
            }
            finally
            {
                try { if (File.Exists(tmp)) File.Delete(tmp); } catch { }
            }
        }

        private sealed record IcoEntry(byte Width, byte Height, byte ColorCount, byte Reserved,
            ushort Planes, ushort BitCount, byte[] Data);

        private static List<IcoEntry> ParseIco(byte[] ico)
        {
            var list = new List<IcoEntry>();
            if (ico.Length < 6) return list;
            int count = BitConverter.ToUInt16(ico, 4);
            for (int i = 0; i < count; i++)
            {
                int e = 6 + i * 16;
                if (e + 16 > ico.Length) break;
                uint size = BitConverter.ToUInt32(ico, e + 8);
                uint offset = BitConverter.ToUInt32(ico, e + 12);
                if (offset + size > ico.Length) continue;
                var data = new byte[size];
                Array.Copy(ico, offset, data, 0, size);
                list.Add(new IcoEntry(ico[e], ico[e + 1], ico[e + 2], ico[e + 3],
                    BitConverter.ToUInt16(ico, e + 4), BitConverter.ToUInt16(ico, e + 6), data));
            }
            return list;
        }

        private static byte[] BuildGroupIcon(List<IcoEntry> entries)
        {
            using var ms = new MemoryStream();
            using var w = new BinaryWriter(ms);
            w.Write((ushort)0);
            w.Write((ushort)1);
            w.Write((ushort)entries.Count);
            for (int i = 0; i < entries.Count; i++)
            {
                IcoEntry e = entries[i];
                w.Write(e.Width); w.Write(e.Height); w.Write(e.ColorCount); w.Write(e.Reserved);
                w.Write(e.Planes); w.Write(e.BitCount);
                w.Write((uint)e.Data.Length);
                w.Write((ushort)(i + 1));
            }
            w.Flush();
            return ms.ToArray();
        }

        private static List<(int, int, int)> EnumerateIconResources(string exePath)
        {
            var found = new List<(int, int, int)>();
            IntPtr module = LoadLibraryEx(exePath, IntPtr.Zero, 0x00000002 /* LOAD_LIBRARY_AS_DATAFILE */);
            if (module == IntPtr.Zero) return found;
            try
            {
                foreach (int type in new[] { 3, 14 })
                {
                    EnumResourceNames(module, (IntPtr)type, (h, t, name, param) =>
                    {
                        int id = name.ToInt32();
                        if (id > 0 && id < 65536)
                        {
                            EnumResourceLanguages(module, (IntPtr)type, name, (h2, t2, n2, lang, p2) =>
                            {
                                found.Add((type, id, lang));
                                return true;
                            }, IntPtr.Zero);
                        }
                        return true;
                    }, IntPtr.Zero);
                }
            }
            finally { FreeLibrary(module); }
            return found;
        }

        private static bool HasIconGroup(string exePath)
        {
            IntPtr module = LoadLibraryEx(exePath, IntPtr.Zero, 0x00000002);
            if (module == IntPtr.Zero) return false;
            try { return FindResource(module, (IntPtr)1, (IntPtr)14) != IntPtr.Zero; }
            finally { FreeLibrary(module); }
        }

        private static void NotifyShell(string path)
        {
            try
            {
                // SHCNE_UPDATEITEM | SHCNF_PATHW | SHCNF_FLUSH
                SHChangeNotify(0x00002000, 0x0005 | 0x1000, path, null);
            }
            catch { }
        }

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern void SHChangeNotify(int eventId, uint flags, string? item1, string? item2);

        [DllImport("shell32.dll")]
        private static extern void SHChangeNotify(int eventId, uint flags, IntPtr item1, IntPtr item2);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr BeginUpdateResource(string fileName, bool deleteExistingResources);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool UpdateResource(IntPtr handle, IntPtr type, IntPtr name,
            ushort language, byte[]? data, uint size);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool EndUpdateResource(IntPtr handle, bool discard);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr LoadLibraryEx(string fileName, IntPtr file, uint flags);

        [DllImport("kernel32.dll")]
        private static extern bool FreeLibrary(IntPtr module);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr FindResource(IntPtr module, IntPtr name, IntPtr type);

        private delegate bool EnumResNameProc(IntPtr module, IntPtr type, IntPtr name, IntPtr param);
        private delegate bool EnumResLangProc(IntPtr module, IntPtr type, IntPtr name, ushort lang, IntPtr param);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool EnumResourceNames(IntPtr module, IntPtr type, EnumResNameProc callback, IntPtr param);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool EnumResourceLanguages(IntPtr module, IntPtr type, IntPtr name,
            EnumResLangProc callback, IntPtr param);

        [StructLayout(LayoutKind.Sequential)]
        private struct PropertyKey
        {
            public Guid FmtId;
            public uint Pid;
        }

        [StructLayout(LayoutKind.Explicit, Size = 24)]
        private struct PropVariant
        {
            [FieldOffset(0)] public ushort Vt;
            [FieldOffset(8)] public IntPtr Ptr;
        }

        [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
        private class ShellLink { }

        [ComImport, Guid("000214F9-0000-0000-C000-000000000046"),
         InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IShellLinkW
        {
            void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder file,
                int maxPath, IntPtr findData, uint flags);
            void GetIDList(out IntPtr idList);
            void SetIDList(IntPtr idList);
            void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder name, int maxName);
            void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string name);
            void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder dir, int maxPath);
            void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string dir);
            void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder args, int maxPath);
            void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string args);
            void GetHotkey(out ushort hotkey);
            void SetHotkey(ushort hotkey);
            void GetShowCmd(out int showCmd);
            void SetShowCmd(int showCmd);
            void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder iconPath,
                int maxPath, out int iconIndex);
            void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string iconPath, int iconIndex);
            void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string relativePath, uint reserved);
            void Resolve(IntPtr window, uint flags);
            void SetPath([MarshalAs(UnmanagedType.LPWStr)] string file);
        }

        [ComImport, Guid("0000010B-0000-0000-C000-000000000046"),
         InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IPersistFile
        {
            void GetClassID(out Guid classId);
            [PreserveSig] int IsDirty();
            void Load([MarshalAs(UnmanagedType.LPWStr)] string fileName, uint mode);
            void Save([MarshalAs(UnmanagedType.LPWStr)] string? fileName, bool remember);
            void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string? fileName);
            void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string fileName);
        }

        [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"),
         InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IPropertyStore
        {
            void GetCount(out uint count);
            void GetAt(uint index, out PropertyKey key);
            void GetValue(ref PropertyKey key, out PropVariant value);
            void SetValue(ref PropertyKey key, ref PropVariant value);
            void Commit();
        }
    }
}

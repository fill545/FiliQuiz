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
        VelopackApp.Build().Run();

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
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); }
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
}

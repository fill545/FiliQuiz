using System.Drawing.Drawing2D;
using Velopack;
using Velopack.Sources;

namespace FiliQuiz;

// Aggiornamento automatico in app, come FILIDESK:
// - il controllo parte subito all'avvio del processo, in parallelo al
//   caricamento dell'interfaccia, cosi' il popup e' pronto appena la
//   finestra appare;
// - il popup compare SOLO se c'e' davvero una versione nuova; se l'app
//   e' gia' aggiornata non compare nulla, solo una riga nel registro;
// - "Aggiorna ora" scarica da GitHub Releases (fill545/FiliQuiz),
//   installa e riavvia da solo; statistiche e progressi stanno nel
//   profilo WebView2 in %LocalAppData%\FiliQuiz e sopravvivono;
// - offline o errori di rete: mai bloccare l'app, solo registro.
internal static class UpdateService
{
    private static Task<UpdateInfo?>? _pendingCheck;
    private static UpdateManager? _manager;
    private static bool _checking;

    // Da chiamare subito all'avvio: non blocca, il controllo viaggia in
    // parallelo mentre l'interfaccia si carica.
    public static void BeginCheck()
    {
        try
        {
            if (_pendingCheck != null) return;
            _manager = new UpdateManager(CreateSource());
            if (!_manager.IsInstalled)
            {
                // Copia non installata con Velopack (es. avvio da cartella
                // di sviluppo): niente controllo, l'app resta usabile.
                Program.Log("[UPDATE] Copia non installata con Velopack: controllo saltato");
                _manager = null;
                return;
            }
            Program.Log("[UPDATE] Controllo aggiornamenti su GitHub Releases " +
                        UpdateConfig.GitHubRepositoryUrl +
                        " | installata: " + (_manager.CurrentVersion?.ToString() ?? "?") +
                        " | IsInstalled: " + _manager.IsInstalled);
            _pendingCheck = _manager.CheckForUpdatesAsync();
        }
        catch (Exception ex)
        {
            Program.Log("[UPDATE] Avvio controllo non riuscito: " +
                        ex.GetType().Name + " " + ex.Message);
            _pendingCheck = null;
            _manager = null;
        }
    }

    private static IUpdateSource CreateSource()
    {
        // Solo per prove locali: FILIQUIZ_UPDATE_FEED puo' puntare a una
        // cartella locale o a un URL con il feed Velopack. In uso normale
        // la variabile non esiste e si usa GitHub Releases.
        string? feed = Environment.GetEnvironmentVariable("FILIQUIZ_UPDATE_FEED");
        if (!string.IsNullOrWhiteSpace(feed))
        {
            Program.Log("[UPDATE] Feed di prova da FILIQUIZ_UPDATE_FEED: " + feed);
            return feed.StartsWith("http", StringComparison.OrdinalIgnoreCase)
                ? new SimpleWebSource(feed)
                : new SimpleFileSource(new DirectoryInfo(feed));
        }
        return new GithubSource(UpdateConfig.GitHubRepositoryUrl, null, false);
    }

    // Da chiamare quando la finestra principale e' visibile: se il
    // controllo avviato all'avvio ha trovato una versione nuova, mostra
    // il popup; altrimenti non fa nulla.
    public static async Task CheckOnStartupAsync(Form owner, Action beforeRestart)
    {
        if (_checking) return;
        _checking = true;
        try
        {
            // Prova visiva del popup senza rete: solo con variabile
            // d'ambiente esplicita, mai in uso normale.
            string? simulate = Environment.GetEnvironmentVariable("FILIQUIZ_SIMULATE_UPDATE");
            if (!string.IsNullOrWhiteSpace(simulate))
            {
                Program.Log("[UPDATE] Simulazione popup versione " + simulate);
                using var sim = new UpdateDialog(simulate);
                sim.UpdateClicked += (_, _) => SimulateDownload(sim);
                sim.ShowDialog(owner);
                return;
            }

            BeginCheck();
            if (_manager == null || _pendingCheck == null) return;
            UpdateManager manager = _manager;
            UpdateInfo? update = await _pendingCheck;
            if (update == null)
            {
                Program.Log("[UPDATE] Nessun aggiornamento disponibile");
                return;
            }

            string version = update.TargetFullRelease.Version.ToString();
            Program.Log("[UPDATE] Nuova versione disponibile: " + version);
            using var dialog = new UpdateDialog(version);
            bool postponed = true;
            dialog.UpdateClicked += async (_, _) =>
            {
                postponed = false;
                try
                {
                    dialog.SetDownloading(0);
                    await manager.DownloadUpdatesAsync(update, progress =>
                    {
                        if (!dialog.IsDisposed)
                            dialog.BeginInvoke(() => dialog.SetDownloading(progress));
                    });
                    Program.Log("[UPDATE] Download completato: installazione e riavvio");
                    dialog.SetInstalling();
                    Application.DoEvents();
                    beforeRestart();
                    manager.ApplyUpdatesAndRestart(update.TargetFullRelease);
                }
                catch (Exception ex)
                {
                    Program.Log("[UPDATE] Download/installazione non riusciti: " +
                                ex.GetType().Name + " " + ex.Message);
                    if (!dialog.IsDisposed)
                    {
                        MessageBox.Show(dialog,
                            "Aggiornamento non riuscito. Controlla la connessione e riprova più tardi.",
                            "FiliQuiz", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                        dialog.Close();
                    }
                }
            };
            dialog.ShowDialog(owner);
            if (postponed)
                Program.Log("[UPDATE] Aggiornamento rimandato dall'utente");
        }
        catch (Exception ex)
        {
            // Offline, GitHub irraggiungibile, feed assente: l'app resta
            // perfettamente usabile, si annota solo nel registro.
            Program.Log("[UPDATE] Controllo non riuscito: " +
                        ex.GetType().Name + " " + ex.Message);
        }
        finally
        {
            _checking = false;
        }
    }

    private static async void SimulateDownload(UpdateDialog dialog)
    {
        for (int p = 0; p <= 100; p += 4)
        {
            if (dialog.IsDisposed) return;
            dialog.SetDownloading(p);
            await Task.Delay(60);
        }
        dialog.SetInstalling();
        await Task.Delay(900);
        if (!dialog.IsDisposed) dialog.Close();
    }
}

// Popup aggiornamento FiliQuiz 3.5: flat design, card bianca, marchio
// FQ piatto, pillola versione, tasti a capsula, barra di download
// a capsula con percentuale. Titolo: "Nuova versione disponibile".
internal sealed class UpdateDialog : Form
{
    public event EventHandler? UpdateClicked;

    private readonly Label _title;
    private readonly Label _message;
    private readonly Panel _progressTrack;
    private readonly Panel _progressFill;
    private readonly Button _updateButton;
    private readonly Button _laterButton;
    private Point _dragOffset;
    private bool _dragging;

    private static readonly Color Ink = Color.FromArgb(29, 29, 31);
    private static readonly Color Blue = Color.FromArgb(0, 113, 227);
    private static readonly Color BlueDark = Color.FromArgb(0, 96, 201);
    private static readonly Color Grey = Color.FromArgb(110, 110, 115);
    private static readonly Color Light = Color.FromArgb(236, 236, 240);
    private static readonly Color Border = Color.FromArgb(210, 210, 215);
    private static readonly Color PillBack = Color.FromArgb(232, 241, 253);

    public UpdateDialog(string version)
    {
        Text = "FiliQuiz";
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterParent;
        MaximizeBox = false;
        MinimizeBox = false;
        ShowInTaskbar = false;
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(480, 356);
        Opacity = 0;
        BackColor = Color.White;
        Font = new Font("Segoe UI", 10F);
        Region = RoundedRegion(ClientRectangle, 28);

        var header = new Panel { Bounds = new Rectangle(0, 0, 480, 88), BackColor = Color.White };
        header.Paint += (_, e) =>
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            // Marchio: quadrato verde scuro con FQ e punto ambra,
            // come l'icona dell'app (niente blu).
            using var mark = new SolidBrush(Color.FromArgb(20, 108, 54));
            using var markPath = RoundedPath(new Rectangle(32, 26, 44, 44), 13);
            e.Graphics.FillPath(mark, markPath);
            using var fqFont = new Font("Segoe UI", 15F, FontStyle.Bold);
            e.Graphics.DrawString("FQ", fqFont, Brushes.White, 36, 36);
            using var dot = new SolidBrush(Color.FromArgb(245, 166, 35));
            e.Graphics.FillEllipse(dot, 66, 56, 7, 7);
            using var brandFont = new Font("Segoe UI", 15F, FontStyle.Bold);
            using var ink = new SolidBrush(Ink);
            e.Graphics.DrawString("FiliQuiz", brandFont, ink, 88, 34);
        };
        header.MouseDown += (_, e) => { _dragging = true; _dragOffset = e.Location; };
        header.MouseMove += (_, e) =>
        {
            if (!_dragging) return;
            Point screen = PointToScreen(e.Location);
            Location = new Point(screen.X - _dragOffset.X, screen.Y - _dragOffset.Y);
        };
        header.MouseUp += (_, _) => _dragging = false;

        var versionPill = new Label
        {
            Text = "v" + version,
            Font = new Font("Segoe UI", 9.5F, FontStyle.Bold),
            ForeColor = Blue,
            BackColor = PillBack,
            TextAlign = ContentAlignment.MiddleCenter,
            Bounds = new Rectangle(372, 34, 76, 30),
        };
        versionPill.Region = RoundedRegion(new Rectangle(0, 0, 76, 30), 15);

        string current = System.Reflection.Assembly.GetExecutingAssembly()
            .GetName().Version?.ToString(3) ?? "";
        _title = new Label
        {
            Text = "Nuova versione disponibile",
            Font = new Font("Segoe UI", 21F, FontStyle.Bold),
            ForeColor = Ink,
            AutoSize = false,
            Bounds = new Rectangle(32, 106, 416, 40),
        };
        _message = new Label
        {
            Text = "FiliQuiz " + version + " è pronta (hai la " + current + ").\n" +
                   "Scaricala ora: al termine l'app si riavvia da sola,\n" +
                   "statistiche, progressi e lingua restano al loro posto.",
            ForeColor = Grey,
            Font = new Font("Segoe UI", 10.5F),
            AutoSize = false,
            Bounds = new Rectangle(32, 152, 416, 66),
        };

        _progressTrack = new Panel
        {
            Bounds = new Rectangle(32, 232, 416, 12),
            BackColor = Light,
            Visible = false,
        };
        _progressTrack.Region = RoundedRegion(new Rectangle(0, 0, 416, 12), 6);
        _progressFill = new Panel { Bounds = new Rectangle(0, 0, 0, 12), BackColor = Blue };
        _progressTrack.Controls.Add(_progressFill);

        _laterButton = MakeButton("Più tardi", new Rectangle(168, 272, 128, 52), Light, Ink, Border);
        _laterButton.DialogResult = DialogResult.Cancel;
        _updateButton = MakeButton("Aggiorna ora", new Rectangle(308, 272, 140, 52), Blue, Color.White, Blue);
        _updateButton.Font = new Font("Segoe UI", 10.5F, FontStyle.Bold);
        _updateButton.Click += (_, _) => UpdateClicked?.Invoke(this, EventArgs.Empty);
        _updateButton.MouseEnter += (_, _) => _updateButton.BackColor = BlueDark;
        _updateButton.MouseLeave += (_, _) => _updateButton.BackColor = Blue;
        _laterButton.MouseEnter += (_, _) => _laterButton.BackColor = Color.FromArgb(224, 224, 230);
        _laterButton.MouseLeave += (_, _) => _laterButton.BackColor = Light;

        Controls.Add(header);
        Controls.Add(versionPill);
        versionPill.BringToFront();
        Controls.Add(_title);
        Controls.Add(_message);
        Controls.Add(_progressTrack);
        Controls.Add(_laterButton);
        Controls.Add(_updateButton);
        AcceptButton = _updateButton;
        CancelButton = _laterButton;
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        // Entrata morbida in espansione percettiva: dissolvenza breve,
        // nessuna ombra o effetto decorativo, coerente col flat design.
        var timer = new System.Windows.Forms.Timer { Interval = 16 };
        timer.Tick += (_, _) =>
        {
            Opacity = Math.Min(1, Opacity + 0.14);
            if (Opacity >= 1)
            {
                timer.Stop();
                timer.Dispose();
            }
        };
        timer.Start();
    }

    private static Button MakeButton(string text, Rectangle bounds, Color back, Color fore, Color border)
    {
        var button = new Button
        {
            Text = text,
            Bounds = bounds,
            BackColor = back,
            ForeColor = fore,
            FlatStyle = FlatStyle.Flat,
            Cursor = Cursors.Hand,
            Font = new Font("Segoe UI", 10.5F),
        };
        button.FlatAppearance.BorderColor = border;
        button.FlatAppearance.BorderSize = 1;
        button.Region = RoundedRegion(new Rectangle(0, 0, bounds.Width, bounds.Height), bounds.Height / 2);
        return button;
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        using var pen = new Pen(Border);
        using var path = RoundedPath(new Rectangle(0, 0, Width - 1, Height - 1), 28);
        e.Graphics.DrawPath(pen, path);
    }

    public void SetDownloading(int percent)
    {
        percent = Math.Clamp(percent, 0, 100);
        _title.Text = "Download aggiornamento";
        _message.Text = "Scaricamento in corso: " + percent + "%";
        _progressFill.Width = 416 * percent / 100;
        _progressTrack.Visible = true;
        _updateButton.Visible = false;
        _laterButton.Visible = false;
        ControlBox = false;
    }

    public void SetInstalling()
    {
        _title.Text = "Installazione aggiornamento";
        _message.Text = "FiliQuiz si riavvierà automaticamente.";
        _progressFill.Width = 416;
        _progressTrack.Visible = true;
    }

    private static GraphicsPath RoundedPath(Rectangle rect, int radius)
    {
        var path = new GraphicsPath();
        int d = radius * 2;
        path.AddArc(rect.X, rect.Y, d, d, 180, 90);
        path.AddArc(rect.Right - d, rect.Y, d, d, 270, 90);
        path.AddArc(rect.Right - d, rect.Bottom - d, d, d, 0, 90);
        path.AddArc(rect.X, rect.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    private static Region RoundedRegion(Rectangle rect, int radius)
    {
        using var path = RoundedPath(rect, radius);
        return new Region(path);
    }
}

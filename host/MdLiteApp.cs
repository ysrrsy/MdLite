using Microsoft.Web.WebView2.Core;
using Microsoft.Win32;

namespace MdLite;

/// <summary>
/// 常驻进程：管理所有窗口、托盘图标，并始终预留一个已加载好网页的隐藏窗口，
/// 下次打开文件时直接拿来用。
/// </summary>
sealed class MdLiteApp : ApplicationContext
{
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const string RunValue = "MdLite";

    public static MdLiteApp Current { get; private set; } = null!;
    public static Task<CoreWebView2Environment> Environment { get; private set; } = null!;
    public static Icon AppIcon { get; } = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? SystemIcons.Application;

    readonly List<MainForm> windows = new();
    readonly Control invoker = new();
    readonly NotifyIcon tray;
    readonly System.Windows.Forms.Timer spareTimer = new() { Interval = 1500 };
    MainForm? spare;
    bool exiting;
    bool finished;
    bool recoveringAll;

    public MdLiteApp(Instance.Server server)
    {
        Current = this;
        Environment = CreateEnvironment();

        invoker.CreateControl();
        server.Request += (path, ticks, mode) => invoker.BeginInvoke(() =>
        {
            if (mode == "exit") Exit();
            else if (mode != "bg") Open(path, ticks);
        });

        spareTimer.Tick += (_, _) =>
        {
            spareTimer.Stop();
            if (spare == null && !exiting) spare = CreateWindow();
        };
        spareTimer.Start();

        SystemEvents.UserPreferenceChanged += OnUserPreferenceChanged;

        tray = new NotifyIcon { Icon = AppIcon, Text = "MdLite", Visible = true, ContextMenuStrip = BuildMenu() };
        tray.MouseClick += (_, e) =>
        {
            if (e.Button == MouseButtons.Left) Open("", DateTime.Now.Ticks);
        };

        // 消息循环开始后（启动时要打开的文件已经开了）再看有没有上次崩溃留下的备份
        invoker.BeginInvoke(OfferRecovery);
    }

    static Task<CoreWebView2Environment> CreateEnvironment()
    {
        var scheme = new CoreWebView2CustomSchemeRegistration(Links.DocScheme)
        {
            HasAuthorityComponent = true,
            TreatAsSecure = true,
            AllowedOrigins = [$"https://{MdLite.MainForm.AppHost}"],
        };
        var options = new CoreWebView2EnvironmentOptions(customSchemeRegistrations: [scheme]);
        return CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.DataDir, "WebView2"), options);
    }

    ContextMenuStrip BuildMenu()
    {
        var menu = new ContextMenuStrip();
        menu.Items.Add("打开文件…", null, (_, _) => Open("", DateTime.Now.Ticks));
        var recent = new ToolStripMenuItem("最近打开");
        menu.Items.Add(recent);
        menu.Items.Add(new ToolStripSeparator());
        var autostart = new ToolStripMenuItem("开机时在后台启动（第一次打开也更快）") { CheckOnClick = true };
        menu.Opening += (_, _) =>
        {
            autostart.Checked = AutostartEnabled;
            FillRecent(recent);
        };
        autostart.Click += (_, _) => SetAutostart(autostart.Checked);
        menu.Items.Add(autostart);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("退出 MdLite", null, (_, _) => Exit());
        return menu;
    }

    void FillRecent(ToolStripMenuItem menu)
    {
        menu.DropDownItems.Clear();
        var list = RecentFiles.Load();
        foreach (var p in list)
        {
            // 文件名后面带上所在文件夹，同名文件也能分清；& 在菜单里是快捷键标记，要转义
            string folder = Path.GetFileName(Path.GetDirectoryName(p)) ?? "";
            var item = new ToolStripMenuItem($"{Path.GetFileName(p)}    —  {folder}".Replace("&", "&&")) { ToolTipText = p };
            item.Click += (_, _) => Open(p, DateTime.Now.Ticks);
            menu.DropDownItems.Add(item);
        }
        if (list.Count == 0)
        {
            menu.DropDownItems.Add(new ToolStripMenuItem("（还没有）") { Enabled = false });
            return;
        }
        menu.DropDownItems.Add(new ToolStripSeparator());
        menu.DropDownItems.Add("清除列表", null, (_, _) => RecentFiles.Clear());
    }

    MainForm CreateWindow()
    {
        var f = new MainForm();
        f.FormClosed += (_, _) =>
        {
            windows.Remove(f);
            if (f == spare) spare = null;
            if (exiting && windows.Count == 0) FinishExit();
        };
        return f;
    }

    /// <param name="restoreBackup">这个文件有自动备份时直接恢复，不再询问</param>
    public void Open(string path, long startedTicks, bool restoreBackup = false)
    {
        if (exiting) return;
        if (path == "")
        {
            using var dlg = new OpenFileDialog
            {
                Title = "打开 Markdown 文件",
                Filter = "Markdown 文件 (*.md;*.markdown)|*.md;*.markdown|所有文件 (*.*)|*.*",
            };
            if (dlg.ShowDialog() != DialogResult.OK) return;
            path = dlg.FileName;
            startedTicks = DateTime.Now.Ticks;
        }
        if (!File.Exists(path))
        {
            MessageBox.Show($"找不到文件：\n{path}", "MdLite", MessageBoxButtons.OK, MessageBoxIcon.Error);
            RecentFiles.Remove(path);
            return;
        }

        // 同一个文件已经开着，就切过去
        var existing = windows.FirstOrDefault(w => string.Equals(w.FilePath, path, StringComparison.OrdinalIgnoreCase));
        if (existing != null)
        {
            if (existing.WindowState == FormWindowState.Minimized) existing.WindowState = FormWindowState.Normal;
            existing.Activate();
            return;
        }

        // 先把文件读出来：读不了（被独占、没有权限、OneDrive 离线文件等）就提示，不占用预热窗口
        byte[] bytes;
        try
        {
            bytes = File.ReadAllBytes(path);
        }
        catch (Exception ex)
        {
            MessageBox.Show($"无法读取文件：\n{path}\n\n{ex.Message}", "MdLite", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }

        RecentFiles.Add(path);
        var form = spare ?? CreateWindow();
        spare = null;
        windows.Add(form);
        _ = form.OpenFileAsync(path, bytes, startedTicks, restoreBackup);

        // 稍后再准备下一个备用窗口，避免和刚打开的窗口抢资源
        spareTimer.Stop();
        spareTimer.Start();
    }

    /// <summary>新窗口和已开窗口位置重叠时错开一点。</summary>
    public void Cascade(Form form)
    {
        var loc = form.Location;
        while (windows.Any(w => w != form && w.Visible && w.Location == loc))
            loc.Offset(28, 28);
        form.Location = loc;
    }

    void OnUserPreferenceChanged(object? sender, UserPreferenceChangedEventArgs e)
    {
        // 切换深色/浅色模式属于 General 类别
        if (e.Category != UserPreferenceCategory.General) return;
        invoker.BeginInvoke(() =>
        {
            foreach (var w in windows) w.ApplyTheme();
            spare?.ApplyTheme();
        });
    }

    // ---------- WebView2 进程意外退出 ----------

    /// <summary>某个窗口的页面进程退出了：关掉它，从磁盘重新打开同一个文件。</summary>
    public void Recover(MainForm form) => invoker.BeginInvoke(() =>
    {
        if (windows.Contains(form) || form == spare) Reopen([form]);
    });

    /// <summary>浏览器进程退出了，所有窗口都失效：重建 WebView2 环境，重新打开所有文件。</summary>
    public void RecoverAll(MainForm from)
    {
        // 每个窗口都会报告一次，只处理第一次；已经被替换掉的旧窗口报告的也忽略
        if (recoveringAll || !(windows.Contains(from) || from == spare)) return;
        recoveringAll = true;
        invoker.BeginInvoke(() =>
        {
            try
            {
                Environment = CreateEnvironment();
                var all = windows.ToList();
                if (spare != null) all.Add(spare);
                Reopen(all);
            }
            finally
            {
                recoveringAll = false;
            }
        });
    }

    void Reopen(List<MainForm> forms)
    {
        var reopen = new List<(string path, bool restore)>();
        var restored = new List<string>();
        var lost = new List<string>();
        foreach (var w in forms)
        {
            if (w.IsDisposed) continue;
            if (w.HasFile)
            {
                // 有修改的文件用自动备份恢复（最后一两秒的输入可能还没备份上）
                bool hasBackup = w.IsDirty && Backup.Load(w.FilePath) != null;
                reopen.Add((w.FilePath, hasBackup));
                if (w.IsDirty) (hasBackup ? restored : lost).Add(w.FileName);
            }
            w.CloseWithoutPrompt(keepBackup: true);
        }
        foreach (var (p, restore) in reopen) Open(p, DateTime.Now.Ticks, restore);
        spareTimer.Stop();
        spareTimer.Start();
        if (restored.Count + lost.Count == 0) return;
        string message = "页面意外退出，已经重新打开文件。";
        if (restored.Count > 0)
            message += "\n\n下面这些文件的修改已从自动备份恢复（最后一两秒的输入可能没有备份上）：\n" + string.Join("\n", restored);
        if (lost.Count > 0) message += "\n\n下面这些文件里还没保存的修改丢失了：\n" + string.Join("\n", lost);
        MessageBox.Show(message, "MdLite", MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }

    // 上次 MdLite 没有正常退出（崩溃、断电、强制关机），留下了没保存的修改：问一下要不要恢复
    void OfferRecovery()
    {
        var open = windows.Select(w => w.FilePath).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var pending = Backup.All().Where(b => !open.Contains(b.Path)).ToList();
        if (pending.Count == 0) return;
        string names = string.Join("\n", pending.Select(b => $"{Path.GetFileName(b.Path)}（{b.Time:M月d日 HH:mm}）"));
        var answer = MessageBox.Show(
            $"MdLite 上次没有正常退出，下面这些文件有还没保存的修改：\n\n{names}\n\n" +
            "是：打开这些文件并恢复修改\n否：丢弃这些修改\n取消：先不处理（下次打开这些文件时再问）",
            "MdLite", MessageBoxButtons.YesNoCancel, MessageBoxIcon.Warning);
        foreach (var b in pending)
        {
            if (answer == DialogResult.Yes) Open(b.Path, DateTime.Now.Ticks, restoreBackup: true);
            else if (answer == DialogResult.No) Backup.Delete(b.Path);
        }
    }

    // ---------- 退出 ----------

    public void CancelExit() => exiting = false;

    void Exit()
    {
        exiting = true;
        foreach (var w in windows.ToList())
        {
            w.Close();
            if (!exiting) return; // 用户在“是否保存”里点了取消
        }
        if (windows.Count == 0) FinishExit();
    }

    void FinishExit()
    {
        // 关闭预热窗口时会再次触发 FormClosed，这里只执行一次
        if (finished) return;
        finished = true;
        SystemEvents.UserPreferenceChanged -= OnUserPreferenceChanged;
        spare?.Close();
        tray.Visible = false;
        tray.Dispose();
        ExitThread();
    }

    static bool AutostartEnabled
    {
        get
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKey);
            return key?.GetValue(RunValue) != null;
        }
    }

    static void SetAutostart(bool on)
    {
        using var key = Registry.CurrentUser.CreateSubKey(RunKey);
        if (on) key.SetValue(RunValue, $"\"{Application.ExecutablePath}\" --background");
        else key.DeleteValue(RunValue, false);
    }
}

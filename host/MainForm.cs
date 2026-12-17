using System.Diagnostics;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace MdLite;

/// <summary>
/// 一个窗口对应一个 md 文件。窗口可以先在后台建好、把网页加载完（预热），
/// 等真正要打开文件时再把内容发给网页并显示，所以打开几乎是瞬间的。
/// </summary>
sealed class MainForm : Form
{
    public const string AppHost = "app.mdlite";

    static readonly JsonSerializerOptions Json = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    readonly WebView2 web;
    readonly System.Windows.Forms.Timer diskTimer;
    readonly Task pageLoaded;
    readonly TaskCompletionSource pageLoadedSource = new();
    bool dark;

    string path = "";
    string dir = "";
    string fileName = "";
    DocFile? doc;
    string? readOnlyReason; // 不为 null 时只读打开，不允许保存
    byte[] diskBytes = []; // 我们所知道的磁盘上的内容，用来区分“自己保存”和“外部修改”
    (long length, DateTime time) diskStamp; // diskBytes 对应的文件大小和修改时间，用来快速判断文件有没有变
    bool dirty;
    bool closeConfirmed;
    bool keepBackup;
    bool checkingDisk; // 正在检查外部修改（可能正弹着对话框）
    bool recheckDisk; // 检查期间又有新的修改，检查完再查一次
    long openStarted; // 用户双击的时刻（用于记录耗时）
    bool warm; // 打开文件时网页是否已经预先加载好
    FileSystemWatcher? watcher;
    DocImages? docImages;

    public string FilePath => path;
    public string FileName => fileName;
    public bool HasFile => path != "";
    public bool IsDirty => dirty;

    public MainForm()
    {
        dark = Theme.IsDark();
        BackColor = Theme.Background(dark);
        Icon = MdLiteApp.AppIcon;
        MinimumSize = new Size(420, 300);
        ShowInTaskbar = true;
        Text = "MdLite";

        web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
        Controls.Add(web);

        diskTimer = new System.Windows.Forms.Timer { Interval = 300 };
        diskTimer.Tick += (_, _) =>
        {
            diskTimer.Stop();
            CheckDisk();
        };

        pageLoaded = pageLoadedSource.Task;
        _ = Handle; // 先建窗口句柄（不显示），WebView2 需要挂在句柄上
        _ = InitWebAsync();
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        Theme.ApplyTitleBar(Handle, dark);
    }

    /// <summary>系统切换了深色/浅色模式。</summary>
    public void ApplyTheme()
    {
        bool d = Theme.IsDark();
        if (d == dark) return;
        dark = d;
        BackColor = Theme.Background(dark);
        web.DefaultBackgroundColor = BackColor;
        if (IsHandleCreated) Theme.ApplyTitleBar(Handle, dark, redraw: true);
    }

    async Task InitWebAsync()
    {
        try
        {
            await web.EnsureCoreWebView2Async(await MdLiteApp.Environment);
        }
        catch (Exception ex)
        {
            if (!IsDisposed) Log.Error("WebView2 初始化失败", ex);
            pageLoadedSource.TrySetException(ex);
            return;
        }

        var core = web.CoreWebView2;
        var s = core.Settings;
        s.AreBrowserAcceleratorKeysEnabled = false; // 屏蔽 F5 刷新、Ctrl+P 等浏览器快捷键，避免误操作丢失修改
        s.IsStatusBarEnabled = false;
        s.IsZoomControlEnabled = true;
        s.IsGeneralAutofillEnabled = false;
        s.IsPasswordAutosaveEnabled = false;
        s.IsSwipeNavigationEnabled = false;
        s.IsReputationCheckingRequired = false; // 只加载本地页面，不需要 SmartScreen 检查

        core.SetVirtualHostNameToFolderMapping(AppHost, Path.Combine(AppContext.BaseDirectory, "web"), CoreWebView2HostResourceAccessKind.Allow);
        // 用自定义安全协议 + WebResourceRequested 提供本地图片，避免预热窗口在 Navigate 之后注册虚拟主机失效，
        // 同时支持 ../ 上级路径、本地绝对路径和 Obsidian 仓库查找
        core.AddWebResourceRequestedFilter($"{Links.DocScheme}://*", CoreWebView2WebResourceContext.Image);
        core.WebResourceRequested += OnWebResourceRequested;

        core.WebMessageReceived += OnWebMessage;
        core.ProcessFailed += OnProcessFailed;
        web.ZoomFactorChanged += (_, _) =>
        {
            if (HasFile) WindowPlacement.Zoom = web.ZoomFactor; // 新窗口沿用最近一次的缩放
        };
        core.NavigationStarting += (_, e) =>
        {
            if (e.Uri.StartsWith($"https://{AppHost}/", StringComparison.OrdinalIgnoreCase)) return;
            e.Cancel = true;
            OpenExternal(e.Uri);
        };
        core.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            OpenExternal(e.Uri);
        };
        core.ContextMenuRequested += OnContextMenuRequested;
        core.PermissionRequested += OnPermissionRequested;

        core.Navigate($"https://{AppHost}/index.html");
        // 不要给预热窗口设 MemoryUsageTargetLevel.Low：实测只是把内存换出到磁盘（提交的内存反而更多），
        // 下次打开文件时要先换回来，预热路径慢 200～300ms
    }

    /// <summary>把文件装进这个（通常已经预热好的）窗口并显示。bytes 是刚从磁盘读出的文件内容。</summary>
    /// <param name="restoreBackup">有自动备份时不再询问，直接恢复（崩溃后重开时用）</param>
    public async Task OpenFileAsync(string filePath, byte[] bytes, long startedTicks, bool restoreBackup = false)
    {
        try
        {
            path = filePath;
            dir = Path.GetDirectoryName(path)!;
            fileName = Path.GetFileName(path);
            openStarted = startedTicks;
            diskBytes = bytes;
            diskStamp = Stamp();
            (doc, string text) = DocFile.Decode(bytes);
            readOnlyReason = ReadOnlyReason(doc);
            UpdateTitle();

            warm = pageLoaded.IsCompleted;
            if (!warm) ShowWindow(); // 冷启动要等浏览器内核启动（约 2 秒），先把窗口显示出来

            try
            {
                await pageLoaded;
            }
            catch (Exception ex)
            {
                if (IsDisposed) return;
                MessageBox.Show("无法启动 WebView2 组件：\n" + ex.Message, "MdLite", MessageBoxButtons.OK, MessageBoxIcon.Error);
                CloseWithoutPrompt();
                return;
            }
            if (IsDisposed) return; // 冷启动时用户在网页加载完之前就关了窗口

            docImages = new DocImages(dir);
            web.ZoomFactor = WindowPlacement.Zoom;
            Post(new { type = "open", text, name = fileName, readOnly = readOnlyReason != null });
            if (warm) ShowWindow();
            StartWatcher();
            OfferRestore(text, bytes, restoreBackup);
        }
        catch (Exception ex)
        {
            Log.Error("打开文件失败：" + filePath, ex);
            MessageBox.Show("打开文件失败：\n" + filePath + "\n\n" + ex.Message, "MdLite", MessageBoxButtons.OK, MessageBoxIcon.Error);
            CloseWithoutPrompt();
        }
    }

    // 这个文件有上次没保存的修改（崩溃、断电后留下的自动备份）：问一下要不要恢复
    void OfferRestore(string diskText, byte[] bytes, bool noAsk)
    {
        var backup = readOnlyReason == null ? Backup.Load(path) : null;
        if (backup == null) return;
        if (backup.Text == diskText)
        {
            Backup.Delete(path);
            return;
        }
        bool changedSince = backup.DiskHash != Backup.Hash(bytes);
        bool restore = noAsk || MessageBox.Show(this,
            $"“{fileName}”有上次没保存的修改（{backup.Time:M月d日 HH:mm} 的自动备份）。\n\n要恢复吗？恢复后还可以按 Ctrl+Z 撤回。" +
            (changedSince ? "\n\n注意：备份之后文件又被其他程序改过，恢复会用备份的内容替换这些修改。" : "") +
            "\n\n选“否”会丢弃这份备份。",
            "MdLite", MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes;
        if (restore) Post(new { type = "restore", text = backup.Text });
        else Backup.Delete(path);
    }

    void SaveBackup(string text)
    {
        try
        {
            Backup.Save(path, diskBytes, text);
        }
        catch (Exception ex)
        {
            Log.Error("自动备份失败：" + path, ex);
        }
    }

    void ShowWindow()
    {
        WindowPlacement.Restore(this);
        MdLiteApp.Current.Cascade(this);
        Show();
        Activate();
    }

    // 只读打开的原因；null 表示可以正常编辑保存
    string? ReadOnlyReason(DocFile d)
    {
        if (!d.Lossless) return "只读：无法识别的编码"; // 保存会改坏没动过的部分
        try
        {
            if (File.GetAttributes(path).HasFlag(FileAttributes.ReadOnly)) return "只读";
        }
        catch
        {
        }
        return null;
    }

    void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            using var json = JsonDocument.Parse(e.WebMessageAsJson);
            var msg = json.RootElement;
            switch (msg.GetProperty("type").GetString())
            {
                case "loaded":
                    pageLoadedSource.TrySetResult();
                    break;
                case "ready":
                    LogStartup();
                    break;
                case "dirty":
                    dirty = msg.GetProperty("dirty").GetBoolean();
                    if (!dirty) Backup.Delete(path); // 改回了原样
                    UpdateTitle();
                    break;
                case "backup":
                    if (dirty && readOnlyReason == null) SaveBackup(msg.GetProperty("text").GetString() ?? "");
                    break;
                case "save":
                    bool ok = Save(msg.GetProperty("text").GetString() ?? "");
                    Post(new { type = ok ? "saved" : "saveFailed" });
                    break;
                case "open":
                    OpenExternal(msg.GetProperty("url").GetString() ?? "");
                    break;
                case "openFiles":
                    // 拖进窗口的文件
                    foreach (var file in e.AdditionalObjects.OfType<CoreWebView2File>().ToList()) OpenExternal(file.Path);
                    break;
                case "close":
                    Close();
                    break;
            }
        }
        catch (Exception ex)
        {
            Log.Error("处理网页消息失败：" + e.WebMessageAsJson[..Math.Min(200, e.WebMessageAsJson.Length)], ex);
        }
    }

    void Post(object msg) => web.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(msg, Json));

    // 正文和表格里的右键菜单由网页自己画（web/src/menu.ts）。浏览器自带的菜单只在查找框这类输入框里出现，
    // 只保留剪切/复制/粘贴一类，去掉“刷新”“另存为”“打印”等
    static readonly HashSet<string> NativeMenuItems = ["cut", "copy", "paste", "pasteAndMatchStyle", "selectAll", "undo", "redo", "emoji"];

    static void OnContextMenuRequested(object? sender, CoreWebView2ContextMenuRequestedEventArgs e)
    {
        var items = e.MenuItems;
        for (int i = items.Count - 1; i >= 0; i--)
            if (!NativeMenuItems.Contains(items[i].Name)) items.RemoveAt(i);
        while (items.Count > 0 && items[0].Kind == CoreWebView2ContextMenuItemKind.Separator) items.RemoveAt(0);
        if (items.Count == 0) e.Handled = true;
    }

    // 网页右键菜单里的“粘贴”要读剪贴板。只对自己的页面放行，不弹询问框
    static void OnPermissionRequested(object? sender, CoreWebView2PermissionRequestedEventArgs e)
    {
        if (e.PermissionKind == CoreWebView2PermissionKind.ClipboardRead && e.Uri.StartsWith($"https://{AppHost}/", StringComparison.OrdinalIgnoreCase))
            e.State = CoreWebView2PermissionState.Allow;
    }

    // 响应页面里的本地图片请求（mdlite-doc://doc/__res?p=...）。
    // 读入 MemoryStream 而不是保持文件句柄，避免占用文件导致外部脚本覆盖图表失败。
    void OnWebResourceRequested(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        var env = web.CoreWebView2.Environment;
        try
        {
            string? raw = DocImages.ExtractRawPath(e.Request.Uri);
            var hit = docImages?.Resolve(raw);
            if (hit != null)
            {
                var info = new FileInfo(hit.Value.FullPath);
                if (info.Exists && info.Length <= DocImages.MaxBytes)
                {
                    byte[] bytes = File.ReadAllBytes(hit.Value.FullPath);
                    var stream = new MemoryStream(bytes, writable: false);
                    e.Response = env.CreateWebResourceResponse(stream, 200, "OK", $"Content-Type: {hit.Value.ContentType}\r\nCache-Control: no-store");
                    return;
                }
            }
        }
        catch (Exception ex)
        {
            Log.Error("读取本地图片失败：" + e.Request.Uri, ex);
        }
        e.Response = env.CreateWebResourceResponse(null, 404, "Not Found", "Cache-Control: no-store");
    }

    void UpdateTitle() =>
        Text = (dirty ? "* " : "") + fileName + (readOnlyReason != null ? $" [{readOnlyReason}]" : "") + " - MdLite";

    bool Save(string text)
    {
        if (doc == null) return false;
        if (readOnlyReason != null)
        {
            MessageBox.Show(this, $"这个文件是只读打开的（{readOnlyReason}），不能保存。", "MdLite", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return false;
        }
        try
        {
            if (!ConfirmOverwrite()) return false;
            byte[] bytes = doc.Encode(text);
            FileSaver.Write(path, bytes);
            diskBytes = bytes; // 写成功之后再更新，之后文件监视看到的就是“自己的保存”
            diskStamp = Stamp();
            Backup.Delete(path);
            return true;
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, "保存失败：\n" + ex.Message, "MdLite", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return false;
        }
    }

    // 保存前再看一眼磁盘：文件监视可能漏掉修改（网络盘、或者刚改还没来得及处理），不能悄悄覆盖别人的修改
    bool ConfirmOverwrite()
    {
        byte[] current;
        try
        {
            current = File.ReadAllBytes(path);
        }
        catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
        {
            return Confirm("文件已经不在原来的位置了（可能被删除或移动）。\n\n要在原位置重新保存一份吗？", warn: true);
        }
        catch (IOException)
        {
            return true; // 读不了（比如正被占用），交给写入时处理
        }
        if (current.AsSpan().SequenceEqual(diskBytes)) return true;
        return Confirm("文件在 MdLite 之外被修改过。\n\n仍然保存吗？（会覆盖其他程序做的修改）", warn: true);
    }

    bool Confirm(string message, bool warn) =>
        MessageBox.Show(this, message, "MdLite", MessageBoxButtons.YesNo,
            warn ? MessageBoxIcon.Warning : MessageBoxIcon.Question,
            warn ? MessageBoxDefaultButton.Button2 : MessageBoxDefaultButton.Button1) == DialogResult.Yes;

    // ---------- 外部修改 ----------

    void StartWatcher()
    {
        try
        {
            watcher = new FileSystemWatcher(dir, fileName)
            {
                NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.Size | NotifyFilters.FileName | NotifyFilters.CreationTime,
                SynchronizingObject = this,
            };
            FileSystemEventHandler kick = (_, _) =>
            {
                diskTimer.Stop();
                diskTimer.Start();
            };
            watcher.Changed += kick;
            watcher.Created += kick;
            watcher.Renamed += (_, e) =>
            {
                if (string.Equals(e.Name, fileName, StringComparison.OrdinalIgnoreCase)) kick(this, e);
            };
            watcher.EnableRaisingEvents = true;
        }
        catch
        {
            // 网络盘等不支持监视的情况：靠切回窗口时的检查和保存前的检查兜底
        }
    }

    protected override void OnActivated(EventArgs e)
    {
        base.OnActivated(e);
        // 文件监视可能漏掉修改（比如网络盘），切回窗口时只要文件大小或修改时间变了就检查一次
        if (HasFile && !checkingDisk && Stamp() != diskStamp)
        {
            diskTimer.Stop();
            diskTimer.Start();
        }
    }

    (long, DateTime) Stamp()
    {
        try
        {
            var info = new FileInfo(path);
            return info.Exists ? (info.Length, info.LastWriteTimeUtc) : (-1, default);
        }
        catch
        {
            return (-1, default);
        }
    }

    void CheckDisk()
    {
        if (checkingDisk)
        {
            recheckDisk = true; // 正在问用户，等对话框关掉再查一次
            return;
        }
        checkingDisk = true;
        try
        {
            CheckDiskCore();
        }
        finally
        {
            checkingDisk = false;
            if (recheckDisk)
            {
                recheckDisk = false;
                diskTimer.Start();
            }
        }
    }

    void CheckDiskCore()
    {
        byte[] bytes;
        try
        {
            bytes = File.ReadAllBytes(path);
        }
        catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
        {
            return; // 文件被删除或移走：保留窗口里的内容，保存时会询问
        }
        catch (IOException)
        {
            diskTimer.Start(); // 文件还被占用，稍后再试
            return;
        }
        catch
        {
            return;
        }
        var stamp = Stamp();
        if (bytes.AsSpan().SequenceEqual(diskBytes))
        {
            diskStamp = stamp;
            return;
        }
        diskBytes = bytes;
        diskStamp = stamp;

        var (newDoc, text) = DocFile.Decode(bytes);
        if (dirty && MessageBox.Show(this,
                "文件已被其他程序修改。\n\n是否重新载入？（会丢弃这里还没保存的修改）",
                "MdLite", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes)
            return;
        doc = newDoc;
        readOnlyReason = ReadOnlyReason(newDoc);
        UpdateTitle();
        Post(new { type = "reload", text, readOnly = readOnlyReason != null });
    }

    // ---------- 链接 ----------

    // Ctrl+单击链接、拖进窗口的文件、页面跳转都走这里。
    // 可能运行代码或访问网络的目标，先让用户确认。
    void OpenExternal(string uri)
    {
        try
        {
            var (kind, target) = Links.Parse(uri, dir);
            switch (kind)
            {
                case Links.Kind.None:
                    return;
                case Links.Kind.Web:
                    Start(target);
                    return;
                case Links.Kind.Scheme:
                    if (Confirm($"这个链接会调用系统中注册的其他程序打开：\n\n{target}\n\n只有在你信任这个文件时才继续。要打开吗？", warn: true))
                        Start(target);
                    return;
            }

            // 网络路径要在访问之前确认：一访问就可能把登录凭据发给对方
            if (Links.IsNetworkPath(target) &&
                !Confirm($"这个链接指向网络上的位置：\n\n{target}\n\n访问它时，Windows 可能会自动把你的登录凭据发给对方。要继续吗？", warn: true))
                return;
            if (Directory.Exists(target))
            {
                Start(target);
                return;
            }
            if (!File.Exists(target))
            {
                MessageBox.Show(this, $"找不到：\n{target}", "MdLite", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            if (Links.IsMarkdown(target))
            {
                MdLiteApp.Current.Open(target, DateTime.Now.Ticks);
                return;
            }
            switch (Links.RiskOf(target))
            {
                case Links.Risk.Warn:
                    if (!Confirm($"这是可执行文件、脚本或快捷方式，打开会直接运行它：\n\n{target}\n\n只有在你信任这个文件时才继续。要运行吗？", warn: true)) return;
                    break;
                case Links.Risk.Confirm:
                    if (!Confirm($"要用系统默认程序打开这个文件吗？\n\n{target}", warn: false)) return;
                    break;
            }
            Start(target);
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, "无法打开：\n" + uri + "\n\n" + ex.Message, "MdLite", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }

    static void Start(string target) => Process.Start(new ProcessStartInfo(target) { UseShellExecute = true });

    // ---------- WebView2 进程意外退出 ----------

    void OnProcessFailed(object? sender, CoreWebView2ProcessFailedEventArgs e)
    {
        Log.Error($"WebView2 进程退出：{e.ProcessFailedKind}，原因 {e.Reason}，退出码 {e.ExitCode}，{(HasFile ? path : "预热窗口")}");
        if (closeConfirmed || IsDisposed) return;
        if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
            MdLiteApp.Current.RecoverAll(this);
        else if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
            MdLiteApp.Current.Recover(this);
    }

    // ---------- 关闭 ----------

    /// <param name="keepBackup">保留未保存修改的自动备份（页面崩溃后重开时要用它恢复）</param>
    public void CloseWithoutPrompt(bool keepBackup = false)
    {
        closeConfirmed = true;
        this.keepBackup = keepBackup;
        Close();
    }

    protected override async void OnFormClosing(FormClosingEventArgs e)
    {
        if (dirty && !closeConfirmed && web.CoreWebView2 != null)
        {
            e.Cancel = true;
            Activate();
            var answer = MessageBox.Show(this, $"是否保存对“{fileName}”的修改？", "MdLite",
                MessageBoxButtons.YesNoCancel, MessageBoxIcon.Warning);
            if (answer == DialogResult.Cancel)
            {
                MdLiteApp.Current.CancelExit();
                return;
            }
            if (answer == DialogResult.Yes)
            {
                string? text = await GetEditorTextAsync();
                if (text == null)
                {
                    // 取不到内容（比如页面已经崩溃）时绝不能当成空文本保存
                    MessageBox.Show(this, "无法取得编辑器里的内容，没有保存。文件保持原样。", "MdLite", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    MdLiteApp.Current.CancelExit();
                    return;
                }
                if (!Save(text))
                {
                    MdLiteApp.Current.CancelExit();
                    return;
                }
            }
            closeConfirmed = true;
            BeginInvoke(Close);
            return;
        }
        watcher?.Dispose();
        if (HasFile)
        {
            WindowPlacement.Save(this);
            if (!keepBackup) Backup.Delete(path); // 已经保存，或者用户选了“不保存”
        }
        base.OnFormClosing(e);
    }

    async Task<string?> GetEditorTextAsync()
    {
        try
        {
            // 脚本出错时返回的是 "null"
            string result = await web.CoreWebView2.ExecuteScriptAsync("window.mdlite.getText()");
            return JsonSerializer.Deserialize<string>(result);
        }
        catch (Exception ex)
        {
            Log.Error("取编辑器内容失败", ex);
            return null;
        }
    }

    void LogStartup()
    {
        try
        {
            long ms = (DateTime.Now.Ticks - openStarted) / TimeSpan.TicksPerMillisecond;
            Directory.CreateDirectory(Program.DataDir);
            string log = Path.Combine(Program.DataDir, "startup.log");
            if (File.Exists(log) && new FileInfo(log).Length > 100_000) File.Delete(log);
            File.AppendAllText(log, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss}\t{ms} ms\t{(warm ? "warm" : "cold")}\t{path}{Environment.NewLine}");
        }
        catch
        {
        }
    }
}

using System.Diagnostics;
using System.Text;
using Microsoft.Web.WebView2.Core;

namespace MdLite;

static class Program
{
    public static readonly string DataDir =
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MdLite");

    static DateTime lastErrorShown;

    [STAThread]
    static void Main(string[] args)
    {
        // 用户双击的时刻：用本进程的启动时间
        long started = Process.GetCurrentProcess().StartTime.Ticks;
        // --background：开机自启，只常驻不开窗口；--exit：让常驻进程退出（安装更新时用）
        string mode = args.Contains("--exit") ? "exit" : args.Contains("--background") ? "bg" : "";
        string? path = args.FirstOrDefault(a => !a.StartsWith("--"));
        if (path != null) path = Path.GetFullPath(path);

        // 已经有 MdLite 在后台运行：把请求交给它，自己马上退出
        if (Instance.TrySend(path ?? "", started, mode)) return;
        if (mode == "exit") return; // 本来就没有在运行

        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        ApplicationConfiguration.Initialize();
        if (!WebView2Available()) return;

        // 常驻进程里一个意外的异常不应该把所有窗口都带走：记到 error.log，提示一下，继续运行
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, e) => ReportError("界面线程异常", e.Exception);
        AppDomain.CurrentDomain.UnhandledException += (_, e) => Log.Error("未处理的异常", e.ExceptionObject as Exception);
        TaskScheduler.UnobservedTaskException += (_, e) =>
        {
            Log.Error("后台任务异常", e.Exception);
            e.SetObserved();
        };

        using var server = Instance.StartServer();
        if (server == null)
        {
            // 另一个实例刚好同时启动，再尝试交给它
            Instance.TrySend(path ?? "", started, mode, retries: 20);
            return;
        }

        var app = new MdLiteApp(server);
        if (mode == "") app.Open(path ?? "", started);
        Application.Run(app);
    }

    /// <summary>
    /// 确认装了 WebView2 运行时。Windows 11 自带；便携版拷到没装过它的 Windows 10 上时，
    /// 直接说清楚缺什么、去哪里下载，而不是等到创建网页时才报一个看不懂的错。
    /// </summary>
    static bool WebView2Available()
    {
        try
        {
            CoreWebView2Environment.GetAvailableBrowserVersionString();
            return true;
        }
        catch (WebView2RuntimeNotFoundException)
        {
            const string url = "https://developer.microsoft.com/microsoft-edge/webview2/";
            var answer = MessageBox.Show(
                "MdLite 需要 Microsoft Edge WebView2 运行时来显示文档，这台电脑上没有找到它。\n\n" +
                "Windows 11 自带这个组件；Windows 10 可以从微软官网免费下载安装（选 Evergreen 版本，不需要重启）。\n\n" +
                "现在打开下载页面吗？",
                "MdLite", MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
            if (answer == DialogResult.Yes) Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            return false;
        }
        catch (Exception ex)
        {
            Log.Error("检查 WebView2 运行时失败", ex);
            return true; // 其他问题留给创建网页时处理
        }
    }

    static void ReportError(string what, Exception ex)
    {
        Log.Error(what, ex);
        // 同一个问题可能连续触发，几秒内只提示一次
        if (DateTime.Now - lastErrorShown < TimeSpan.FromSeconds(5)) return;
        lastErrorShown = DateTime.Now;
        MessageBox.Show("MdLite 遇到了一个内部错误（已记录到 error.log）：\n\n" + ex.Message,
            "MdLite", MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }
}

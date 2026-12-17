using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Win32;

namespace MdLite;

/// <summary>记住窗口位置、大小和缩放比例。</summary>
static class WindowPlacement
{
    record Saved(int X, int Y, int W, int H, bool Max, double Zoom = 1);

    static string FilePath => Path.Combine(Program.DataDir, "window.json");

    static double? zoom;

    /// <summary>网页缩放比例（Ctrl+滚轮）。新打开的窗口沿用最近一次的缩放。</summary>
    public static double Zoom
    {
        get => zoom ??= Read()?.Zoom ?? 1;
        set => zoom = Math.Clamp(value, 0.25, 5);
    }

    static Saved? Read()
    {
        try
        {
            return JsonSerializer.Deserialize<Saved>(File.ReadAllText(FilePath));
        }
        catch
        {
            return null; // 没有保存过或文件损坏
        }
    }

    public static void Restore(Form form)
    {
        form.StartPosition = FormStartPosition.Manual;
        var s = Read();
        var rect = s == null ? Rectangle.Empty : new Rectangle(s.X, s.Y, s.W, s.H);
        if (s != null && Screen.AllScreens.Any(sc => sc.WorkingArea.IntersectsWith(rect)))
        {
            form.Bounds = rect;
            if (s.Max) form.WindowState = FormWindowState.Maximized;
            return;
        }
        // 默认：主屏幕居中
        var area = Screen.PrimaryScreen!.WorkingArea;
        var size = new Size(Math.Min(1000, area.Width - 40), Math.Min(820, area.Height - 40));
        form.Bounds = new Rectangle(area.X + (area.Width - size.Width) / 2, area.Y + (area.Height - size.Height) / 2, size.Width, size.Height);
    }

    public static void Save(Form form)
    {
        try
        {
            var b = form.WindowState == FormWindowState.Normal ? form.Bounds : form.RestoreBounds;
            Directory.CreateDirectory(Program.DataDir);
            File.WriteAllText(FilePath, JsonSerializer.Serialize(
                new Saved(b.X, b.Y, b.Width, b.Height, form.WindowState == FormWindowState.Maximized, Zoom)));
        }
        catch
        {
        }
    }
}

static class Theme
{
    public static bool IsDark()
    {
        using var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
        return key?.GetValue("AppsUseLightTheme") is int v && v == 0;
    }

    public static Color Background(bool dark) => dark ? Color.FromArgb(0x1e, 0x1f, 0x22) : Color.White;

    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

    [DllImport("user32.dll")]
    static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);

    public static void ApplyTitleBar(IntPtr hwnd, bool dark, bool redraw = false)
    {
        int v = dark ? 1 : 0;
        DwmSetWindowAttribute(hwnd, 20, ref v, sizeof(int)); // DWMWA_USE_IMMERSIVE_DARK_MODE
        // 已经显示的窗口要让系统重画一次标题栏：SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED
        if (redraw) SetWindowPos(hwnd, IntPtr.Zero, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0004 | 0x0010 | 0x0020);
    }
}

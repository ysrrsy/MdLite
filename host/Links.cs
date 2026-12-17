using System.Text.RegularExpressions;

namespace MdLite;

/// <summary>
/// 判断一个链接指向哪里、打开前要不要确认（Ctrl+单击、拖入文件、页面跳转都走这里）。
/// </summary>
static partial class Links
{
    public const string DocHost = "doc.mdlite";
    public const string DocScheme = "mdlite-doc";

    public enum Kind
    {
        None, // 空链接，或者只有 #锚点（由网页自己跳转）
        Web, // http/https/mailto
        Scheme, // 其他协议，可能调起任意注册过的程序
        Local, // 本地或网络路径（已转成完整路径）
    }

    public enum Risk
    {
        None, // 常见文档和图片：直接打开
        Confirm, // 其他文件：先问一下
        Warn, // 可执行文件、脚本、快捷方式：醒目警告
    }

    [GeneratedRegex(@"^[a-zA-Z][a-zA-Z0-9+.-]*:")]
    private static partial Regex SchemeRe();

    [GeneratedRegex(@"^([a-zA-Z]:[\\/]|\\\\)")]
    private static partial Regex WindowsPathRe();

    /// <summary>把链接解析成网址，或者完整的本地路径（相对路径相对于 md 文件所在目录）。</summary>
    public static (Kind kind, string target) Parse(string uri, string dir)
    {
        uri = uri.Trim();
        if (uri == "" || uri.StartsWith('#')) return (Kind.None, "");
        if (uri.StartsWith($"{DocScheme}://", StringComparison.OrdinalIgnoreCase)
            || uri.StartsWith($"https://{DocHost}/__res?", StringComparison.OrdinalIgnoreCase))
        {
            string? raw = DocImages.ExtractRawPath(uri);
            if (string.IsNullOrWhiteSpace(raw) || raw.StartsWith($"{DocScheme}:", StringComparison.OrdinalIgnoreCase))
                return (Kind.None, "");
            return Parse(raw, dir);
        }
        if (uri.StartsWith($"https://{DocHost}/", StringComparison.OrdinalIgnoreCase))
            return Relative(uri[(DocHost.Length + 9)..], dir);
        if (uri.StartsWith("file:", StringComparison.OrdinalIgnoreCase))
            return (Kind.Local, new Uri(uri).LocalPath);
        if (WindowsPathRe().IsMatch(uri))
            return (Kind.Local, Path.GetFullPath(StripSuffix(uri)));
        if (SchemeRe().IsMatch(uri))
        {
            string scheme = uri[..uri.IndexOf(':')].ToLowerInvariant();
            return (scheme is "http" or "https" or "mailto" ? Kind.Web : Kind.Scheme, uri);
        }
        return Relative(uri, dir);
    }

    static (Kind, string) Relative(string rel, string dir)
    {
        string p = Uri.UnescapeDataString(StripSuffix(rel));
        if (p == "") return (Kind.None, "");
        return (Kind.Local, Path.GetFullPath(Path.Combine(dir, p.Replace('/', '\\'))));
    }

    // 去掉 #锚点 和 ?参数（Windows 文件名里不会有 ?）
    static string StripSuffix(string s)
    {
        int i = s.IndexOfAny(['#', '?']);
        return i < 0 ? s : s[..i];
    }

    public static bool IsMarkdown(string path) =>
        Path.GetExtension(path).ToLowerInvariant() is ".md" or ".markdown";

    // 访问网络路径时，Windows 可能会自动把登录凭据发给对方，所以要在访问之前确认
    public static bool IsNetworkPath(string path) => path.StartsWith(@"\\");

    /// <summary>按文件类型判断打开前要不要确认（网络路径另外单独确认）。</summary>
    public static Risk RiskOf(string path)
    {
        string ext = Path.GetExtension(path);
        if (Executable.Contains(ext)) return Risk.Warn;
        if (SafeDocument.Contains(ext)) return Risk.None;
        return Risk.Confirm;
    }

    // 打开就会运行代码的类型
    static readonly HashSet<string> Executable = new(StringComparer.OrdinalIgnoreCase)
    {
        ".exe", ".com", ".scr", ".pif", ".bat", ".cmd", ".ps1", ".psm1", ".psd1", ".vbs", ".vbe", ".js", ".jse",
        ".wsf", ".wsh", ".wsc", ".hta", ".msc", ".msi", ".msp", ".mst", ".msix", ".msixbundle", ".appx", ".appxbundle",
        ".application", ".appref-ms", ".lnk", ".url", ".website", ".cpl", ".reg", ".inf", ".scf", ".jar", ".chm",
        ".library-ms", ".search-ms", ".searchconnector-ms", ".settingcontent-ms", ".diagcab", ".xbap", ".dll", ".ocx",
        ".sys", ".iso", ".img", ".vhd", ".vhdx", ".docm", ".xlsm", ".pptm", ".xlam", ".dotm",
    };

    // 不含宏、不会执行代码的常见文档、图片和音视频
    static readonly HashSet<string> SafeDocument = new(StringComparer.OrdinalIgnoreCase)
    {
        ".pdf", ".txt", ".csv", ".tsv", ".log", ".docx", ".xlsx", ".pptx", ".odt", ".ods", ".odp", ".rtf",
        ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".tif", ".tiff", ".ico", ".heic", ".avif",
        ".mp3", ".wav", ".m4a", ".flac", ".mp4", ".mov", ".mkv", ".avi", ".webm",
    };
}

using System.Text.Json;
using System.Text.RegularExpressions;

namespace MdLite;

/// <summary>
/// 解析 Markdown 里引用的本地图片路径（供 WebView2 的 WebResourceRequested 使用）。
/// 查找顺序与 Obsidian 一致：本地绝对路径 → 相对当前文档目录（含 ../）→ Obsidian 仓库根 → 附件目录 → 仓库内最短路径。
/// 绝不自动访问 UNC 网络路径，只放行常见图片格式。
/// </summary>
sealed partial class DocImages
{
    public const long MaxBytes = 64 * 1024 * 1024; // 单张图片上限 64 MB，防止误读超大文件占满内存

    static readonly Dictionary<string, string> MimeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        [".png"] = "image/png",
        [".jpg"] = "image/jpeg",
        [".jpeg"] = "image/jpeg",
        [".gif"] = "image/gif",
        [".webp"] = "image/webp",
        [".svg"] = "image/svg+xml",
        [".bmp"] = "image/bmp",
        [".ico"] = "image/x-icon",
        [".avif"] = "image/avif",
        [".tif"] = "image/tiff",
        [".tiff"] = "image/tiff",
        [".heic"] = "image/heic",
    };

    static readonly HashSet<string> SkipDirs = new(StringComparer.OrdinalIgnoreCase)
    {
        ".obsidian", ".git", ".trash", "node_modules", ".vs", "bin", "obj",
    };

    [GeneratedRegex(@"^[a-zA-Z]:[\\/]")]
    private static partial Regex DrivePathRe();

    [GeneratedRegex(@"^[a-zA-Z][a-zA-Z0-9+.-]*:")]
    private static partial Regex SchemeRe();

    readonly string dir;
    bool vaultChecked;
    string? vaultRoot;
    string? attachmentFolder;
    List<string>? vaultImages; // 相对于 vaultRoot 的路径（使用 '\' 分隔）

    public DocImages(string dir) => this.dir = dir;

    /// <summary>从自定义协议/虚拟主机请求 URL 中取出原始图片路径。</summary>
    public static string? ExtractRawPath(string requestUri)
    {
        if (!Uri.TryCreate(requestUri, UriKind.Absolute, out var uri)) return null;
        string query = uri.Query;
        if (query.StartsWith('?'))
        {
            foreach (var part in query[1..].Split('&', StringSplitOptions.RemoveEmptyEntries))
            {
                if (part.StartsWith("p=", StringComparison.Ordinal))
                    return Uri.UnescapeDataString(part[2..]);
            }
        }
        // 兼容直接拼在路径里的旧格式（如 https://doc.mdlite/img/a.png）
        string path = uri.AbsolutePath.TrimStart('/');
        return path == "" || path.Equals("__res", StringComparison.OrdinalIgnoreCase) ? null : Uri.UnescapeDataString(path);
    }

    public (string FullPath, string ContentType)? Resolve(string? rawPath)
    {
        if (string.IsNullOrWhiteSpace(rawPath)) return null;
        string s = rawPath.Trim();
        if (s.Length >= 2 && s[0] == '<' && s[^1] == '>') s = s[1..^1].Trim();
        if (s == "") return null;

        // 绝不静默访问网络路径（\\server\... 或 //server/...），防止 Windows 自动发送登录凭据
        if (s.StartsWith(@"\\") || s.StartsWith("//")) return null;

        // 依次尝试原样、URL 解码、去掉 #/? 后缀的组合：既兼容目录/文件名里的 # 和 %，也兼容 %20 和 ?v=1/#center
        foreach (var candidate in ExpandCandidates(s))
        {
            var found = ResolveCandidate(candidate);
            if (found != null) return found;
        }
        return null;
    }

    static IEnumerable<string> ExpandCandidates(string s)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        string? unescaped = TryUnescape(s);
        string stripped = StripSuffix(s);
        string? strippedUnescaped = TryUnescape(stripped);

        foreach (var c in new[] { s, unescaped, stripped, strippedUnescaped })
        {
            if (!string.IsNullOrWhiteSpace(c) && seen.Add(c)) yield return c;
        }
    }

    static string? TryUnescape(string s)
    {
        try
        {
            return Uri.UnescapeDataString(s);
        }
        catch
        {
            return null;
        }
    }

    static string StripSuffix(string s)
    {
        int i = s.IndexOfAny(['#', '?']);
        return i < 0 ? s : s[..i];
    }

    (string FullPath, string ContentType)? ResolveCandidate(string candidate)
    {
        // 1. file:// URL（只接受本机文件，拒绝 UNC 网络主机）
        if (candidate.StartsWith("file:", StringComparison.OrdinalIgnoreCase))
        {
            if (!Uri.TryCreate(candidate, UriKind.Absolute, out var uri) || !uri.IsFile || uri.IsUnc) return null;
            return TryFile(uri.LocalPath);
        }

        // 2. Windows 本地绝对路径（C:\... 或 C:/...）
        if (DrivePathRe().IsMatch(candidate))
            return TryFile(candidate);

        // 其他协议（http/https/data/ms-* 等）不作为本地文件处理
        if (SchemeRe().IsMatch(candidate)) return null;

        string normalized = candidate.Replace('/', '\\');
        bool rooted = normalized.StartsWith('\\');
        string rel = normalized.TrimStart('\\');
        if (rel == "") return null;

        // 3. 相对当前 .md 文件所在目录（天然支持 ./、子目录和 ../）
        if (!rooted && dir != "")
        {
            var hit = TryFile(Path.Combine(dir, rel));
            if (hit != null) return hit;
        }

        // 4. Obsidian 仓库回退（仓库根、附件目录、仓库内最短路径）
        EnsureVault();
        if (vaultRoot != null)
        {
            // 4a. 相对仓库根目录（同时覆盖 /assets/a.png 和嵌套笔记引用 03-图表/a.png）
            var hit = TryFile(Path.Combine(vaultRoot, rel));
            if (hit != null) return hit;

            // 4b. Obsidian 配置的附件目录（.obsidian/app.json → attachmentFolderPath）
            if (!string.IsNullOrWhiteSpace(attachmentFolder))
            {
                string? attachBase = ResolveAttachmentBase(attachmentFolder);
                if (attachBase != null)
                {
                    hit = TryFile(Path.Combine(attachBase, rel));
                    if (hit != null) return hit;
                }
            }

            // 4c. 仓库内最短路径匹配（如 ![alt](fig.png) 或 ![[fig.png]] 位于某个子目录下）
            hit = FindInVault(rel, refreshOnMiss: true);
            if (hit != null) return hit;
        }

        // 5. 若不在 Obsidian 仓库里但写了前导 '/'，再试一次相对当前目录
        if (rooted && dir != "")
        {
            var hit = TryFile(Path.Combine(dir, rel));
            if (hit != null) return hit;
        }

        return null;
    }

    string? ResolveAttachmentBase(string folder)
    {
        string f = folder.Trim();
        if (f == "" || f == ".") return dir != "" ? dir : vaultRoot;
        if (f == "/") return vaultRoot;
        if (f.StartsWith("./", StringComparison.Ordinal) || f.StartsWith(@".\", StringComparison.Ordinal))
            return dir != "" ? Path.Combine(dir, f[2..].Replace('/', '\\')) : null;
        return vaultRoot != null ? Path.Combine(vaultRoot, f.TrimStart('/', '\\').Replace('/', '\\')) : null;
    }

    (string FullPath, string ContentType)? FindInVault(string rel, bool refreshOnMiss)
    {
        if (vaultRoot == null || rel.Contains("..", StringComparison.Ordinal)) return null;
        vaultImages ??= ScanVaultImages(vaultRoot);

        string? match = MatchInIndex(vaultImages, rel);
        if (match == null && refreshOnMiss)
        {
            // 文档打开期间可能新生成了图表文件，未命中时刷新一次索引
            vaultImages = ScanVaultImages(vaultRoot);
            match = MatchInIndex(vaultImages, rel);
        }
        return match != null ? TryFile(Path.Combine(vaultRoot, match)) : null;
    }

    static string? MatchInIndex(List<string> index, string rel)
    {
        string suffix = "\\" + rel;
        string? best = null;
        foreach (var entry in index)
        {
            bool matched = entry.Equals(rel, StringComparison.OrdinalIgnoreCase)
                || entry.EndsWith(suffix, StringComparison.OrdinalIgnoreCase);
            if (!matched) continue;
            // 有多个同名文件时优先选路径更短的（更靠近仓库根目录）
            if (best == null || entry.Length < best.Length) best = entry;
        }
        return best;
    }

    static List<string> ScanVaultImages(string root)
    {
        var list = new List<string>();
        var stack = new Stack<string>();
        stack.Push(root);
        while (stack.Count > 0)
        {
            string current = stack.Pop();
            IEnumerable<string> entries;
            try
            {
                entries = Directory.EnumerateFileSystemEntries(current);
            }
            catch
            {
                continue;
            }
            foreach (var entry in entries)
            {
                try
                {
                    var attr = File.GetAttributes(entry);
                    if (attr.HasFlag(FileAttributes.Directory))
                    {
                        string name = Path.GetFileName(entry);
                        if (!SkipDirs.Contains(name)) stack.Push(entry);
                    }
                    else if (MimeTypes.ContainsKey(Path.GetExtension(entry)))
                    {
                        list.Add(Path.GetRelativePath(root, entry));
                    }
                }
                catch
                {
                }
            }
        }
        return list;
    }

    void EnsureVault()
    {
        if (vaultChecked) return;
        vaultChecked = true;
        if (dir == "") return;
        try
        {
            var cur = new DirectoryInfo(dir);
            while (cur != null)
            {
                string obsidian = Path.Combine(cur.FullName, ".obsidian");
                if (Directory.Exists(obsidian))
                {
                    vaultRoot = cur.FullName;
                    attachmentFolder = ReadAttachmentFolder(Path.Combine(obsidian, "app.json"));
                    return;
                }
                cur = cur.Parent;
            }
        }
        catch
        {
        }
    }

    static string? ReadAttachmentFolder(string appJsonPath)
    {
        try
        {
            if (!File.Exists(appJsonPath)) return null;
            using var doc = JsonDocument.Parse(File.ReadAllText(appJsonPath));
            if (doc.RootElement.TryGetProperty("attachmentFolderPath", out var prop) && prop.ValueKind == JsonValueKind.String)
                return prop.GetString();
        }
        catch
        {
        }
        return null;
    }

    static (string FullPath, string ContentType)? TryFile(string path)
    {
        try
        {
            string full = Path.GetFullPath(path);
            if (Links.IsNetworkPath(full)) return null;
            string ext = Path.GetExtension(full);
            if (!MimeTypes.TryGetValue(ext, out string? mime)) return null;
            if (!File.Exists(full)) return null;
            return (full, mime);
        }
        catch
        {
            return null;
        }
    }
}

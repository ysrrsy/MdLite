using System.Text;

namespace MdLite;

/// <summary>
/// 记住文件原来的编码、BOM 和换行符，保存时原样还原。
/// 编辑器内部统一使用 \n 换行。
/// </summary>
sealed class DocFile
{
    public Encoding Encoding { get; }

    /// <summary>
    /// 不做修改直接保存，能否得到和原文件完全相同的字节。
    /// 不能的话（编码认错了、文件里有坏字节），保存会改坏没动过的部分，只能只读打开。
    /// </summary>
    public bool Lossless { get; }

    readonly string newline; // 新增的行用的换行符：原文里最多的那种
    // 只在原文混用了几种换行符时才需要逐行记录
    readonly string[]? lines; // 原文各行（不含换行符）
    readonly string[]? breaks; // 每行后面原来的换行符，最后一行是 ""

    DocFile(Encoding encoding, string newline, string[]? lines, string[]? breaks, byte[] original, string text)
    {
        Encoding = encoding;
        this.newline = newline;
        this.lines = lines;
        this.breaks = breaks;
        Lossless = Encode(text).AsSpan().SequenceEqual(original);
    }

    public static (DocFile doc, string text) Decode(byte[] bytes)
    {
        Encoding enc;
        int skip = 0;
        if (bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF)
        {
            enc = new UTF8Encoding(true);
            skip = 3;
        }
        else if (bytes.Length >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE)
        {
            enc = new UnicodeEncoding(false, true);
            skip = 2;
        }
        else if (bytes.Length >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF)
        {
            enc = new UnicodeEncoding(true, true);
            skip = 2;
        }
        else
        {
            try
            {
                new UTF8Encoding(false, true).GetString(bytes);
                enc = new UTF8Encoding(false);
            }
            catch (DecoderFallbackException)
            {
                // 不是合法 UTF-8，多半是 GBK/GB2312 编码的老文件
                enc = Encoding.GetEncoding("GB18030");
            }
        }

        string raw = enc.GetString(bytes, skip, bytes.Length - skip);
        var lines = new List<string>();
        var breaks = new List<string>();
        int crlf = 0, lf = 0, cr = 0, start = 0;
        for (int i = 0; i < raw.Length; i++)
        {
            char c = raw[i];
            if (c != '\n' && c != '\r') continue;
            lines.Add(raw[start..i]);
            if (c == '\r' && i + 1 < raw.Length && raw[i + 1] == '\n')
            {
                breaks.Add("\r\n");
                crlf++;
                i++;
            }
            else if (c == '\r')
            {
                breaks.Add("\r");
                cr++;
            }
            else
            {
                breaks.Add("\n");
                lf++;
            }
            start = i + 1;
        }
        lines.Add(raw[start..]);
        breaks.Add("");

        string newline = crlf > lf && crlf >= cr ? "\r\n" : cr > lf && cr > crlf ? "\r" : "\n";
        bool mixed = (crlf > 0 ? 1 : 0) + (lf > 0 ? 1 : 0) + (cr > 0 ? 1 : 0) > 1;
        string text = string.Join('\n', lines);
        var doc = mixed
            ? new DocFile(enc, newline, lines.ToArray(), breaks.ToArray(), bytes, text)
            : new DocFile(enc, newline, null, null, bytes, text);
        return (doc, text);
    }

    public byte[] Encode(string text)
    {
        string body;
        if (lines == null)
        {
            body = newline == "\n" ? text : text.Replace("\n", newline);
        }
        else
        {
            string[] cur = text.Split('\n');
            string[] ends = BreaksFor(cur);
            var sb = new StringBuilder(text.Length + cur.Length);
            for (int j = 0; j < cur.Length; j++) sb.Append(cur[j]).Append(ends[j]);
            body = sb.ToString();
        }
        byte[] preamble = Encoding.GetPreamble();
        byte[] data = Encoding.GetBytes(body);
        if (preamble.Length == 0) return data;
        var all = new byte[preamble.Length + data.Length];
        preamble.CopyTo(all, 0);
        data.CopyTo(all, preamble.Length);
        return all;
    }

    // ---------- 换行符混用的文件：逐行决定换行符 ----------

    /// <summary>
    /// 新文本每一行后面用什么换行符：没改动的行保留原来的，改动过的行沿用被它替换的那一行的，
    /// 新增的行用 newline。这样保存时只有真正改动的行会变。
    /// </summary>
    string[] BreaksFor(string[] cur)
    {
        string[] orig = lines!;
        int n = orig.Length, m = cur.Length;
        var ends = new string?[m];
        int p = 0;
        while (p < n && p < m && orig[p] == cur[p])
        {
            ends[p] = breaks![p];
            p++;
        }
        int s = 0;
        while (s < n - p && s < m - p && orig[n - 1 - s] == cur[m - 1 - s])
        {
            ends[m - 1 - s] = breaks![n - 1 - s];
            s++;
        }
        MatchMiddle(p, n - s, p, m - s, cur, ends);

        var result = new string[m];
        for (int j = 0; j < m; j++)
            result[j] = j == m - 1 ? "" : string.IsNullOrEmpty(ends[j]) ? newline : ends[j]!;
        return result;
    }

    // 中间那段用最长公共子序列找出没改动的行，其余部分成段配对
    void MatchMiddle(int a0, int a1, int b0, int b1, string[] cur, string?[] ends)
    {
        string[] orig = lines!;
        int n = a1 - a0, m = b1 - b0;
        if (n == 0 || m == 0) return;
        if ((long)n * m > 1_000_000)
        {
            // 改动太大时不逐行比对，按顺序配对
            Pair(a0, a1, b0, b1, ends);
            return;
        }
        var len = new int[n + 1, m + 1];
        for (int i = n - 1; i >= 0; i--)
            for (int j = m - 1; j >= 0; j--)
                len[i, j] = orig[a0 + i] == cur[b0 + j] ? len[i + 1, j + 1] + 1 : Math.Max(len[i + 1, j], len[i, j + 1]);

        int x = 0, y = 0, hx = 0, hy = 0; // hx/hy：当前这段改动的起点
        while (x < n && y < m)
        {
            if (orig[a0 + x] == cur[b0 + y])
            {
                Pair(a0 + hx, a0 + x, b0 + hy, b0 + y, ends);
                ends[b0 + y] = breaks![a0 + x];
                x++;
                y++;
                hx = x;
                hy = y;
            }
            else if (len[x + 1, y] >= len[x, y + 1]) x++;
            else y++;
        }
        Pair(a0 + hx, a0 + n, b0 + hy, b0 + m, ends);
    }

    // 一段被替换的行：新行按顺序沿用旧行的换行符，多出来的新行留空（之后用 newline）
    void Pair(int a0, int a1, int b0, int b1, string?[] ends)
    {
        for (int k = 0; k < a1 - a0 && k < b1 - b0; k++) ends[b0 + k] = breaks![a0 + k];
    }
}

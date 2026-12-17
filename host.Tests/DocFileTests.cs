using System.Text;
using MdLite;

namespace MdLite.Tests;

public class DocFileTests
{
    static DocFileTests() => Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);

    static byte[] Utf8(string s) => new UTF8Encoding(false).GetBytes(s);

    static byte[] WithPreamble(Encoding enc, string s) => [.. enc.GetPreamble(), .. enc.GetBytes(s)];

    public static TheoryData<string, byte[]> Samples() => new()
    {
        { "utf8-lf", Utf8("# 标题\n\n正文\n") },
        { "utf8-crlf-no-final-newline", Utf8("a\r\nb\r\nc") },
        { "utf8-bom-crlf", WithPreamble(new UTF8Encoding(true), "# 标题\r\n表格 | 1\r\n") },
        { "utf16le-bom", WithPreamble(new UnicodeEncoding(false, true), "中文\r\nabc\r\n") },
        { "utf16be-bom", WithPreamble(new UnicodeEncoding(true, true), "中文\nabc\n") },
        { "gb18030", Encoding.GetEncoding("GB18030").GetBytes("# 老文件\r\n中文内容\r\n") },
        { "cr-only", Utf8("a\rb\rc\r") },
        { "mixed", Utf8("a\r\nb\nc\r\nd\n") },
        { "mixed-with-lone-cr", Utf8("a\rb\r\nc") },
        { "empty", [] },
    };

    [Theory]
    [MemberData(nameof(Samples))]
    public void UnchangedTextRoundTripsByteForByte(string name, byte[] bytes)
    {
        var (doc, text) = DocFile.Decode(bytes);
        Assert.True(doc.Lossless, name);
        Assert.DoesNotContain('\r', text);
        Assert.Equal(bytes, doc.Encode(text));
    }

    [Fact]
    public void UniformCrlfFileWritesCrlfForNewLines()
    {
        var (doc, text) = DocFile.Decode(Utf8("a\r\nb\r\n"));
        Assert.Equal(Utf8("a\r\nx\r\nb\r\n"), doc.Encode(text.Replace("a\n", "a\nx\n")));
    }

    [Fact]
    public void MixedFileKeepsTheBreakOfAnEditedLine()
    {
        var (doc, text) = DocFile.Decode(Utf8("a\r\nb\nc\r\nd\n"));
        Assert.Equal(Utf8("a\r\nB\nc\r\nd\n"), doc.Encode(text.Replace("b", "B")));
    }

    [Fact]
    public void MixedFileUsesTheMajorityBreakForInsertedLines()
    {
        // 两个 CRLF、一个 LF：新增的行用 CRLF，其余行不动
        var (doc, text) = DocFile.Decode(Utf8("a\r\nb\r\nc\n"));
        Assert.Equal(Utf8("a\r\nx\r\nb\r\nc\n"), doc.Encode(text.Replace("a\n", "a\nx\n")));
    }

    [Fact]
    public void MixedFileDeletingALineKeepsTheOthers()
    {
        var (doc, text) = DocFile.Decode(Utf8("a\r\nb\nc\r\n"));
        Assert.Equal(Utf8("a\r\nc\r\n"), doc.Encode(text.Replace("b\n", "")));
    }

    [Fact]
    public void MixedFileWithSeveralEditsOnlyChangesTheEditedLines()
    {
        string[] breaks = ["\r\n", "\n", "\r\n", "\n", "\r\n", "\n", "\r\n", "\n", "\r\n", "\n"];
        string Build(string[] lines, string[] ends) => string.Concat(lines.Select((l, i) => l + ends[i]));
        string[] lines = Enumerable.Range(1, 10).Select(i => $"line{i}").ToArray();
        var (doc, text) = DocFile.Decode(Utf8(Build(lines, breaks)));

        // 改第 2 行，在第 5 行后插入一行，改第 8 行
        var cur = text.Split('\n').ToList();
        cur[1] = "LINE2";
        cur[7] = "LINE8";
        cur.Insert(5, "new");
        byte[] saved = doc.Encode(string.Join('\n', cur));

        string[] expectLines = ["line1", "LINE2", "line3", "line4", "line5", "new", "line6", "line7", "LINE8", "line9", "line10"];
        // 新增的行用占多数的换行符（这里 CRLF 和 LF 一样多，用 LF），其余行保留原来的
        string[] expectBreaks = ["\r\n", "\n", "\r\n", "\n", "\r\n", "\n", "\n", "\r\n", "\n", "\r\n", "\n"];
        Assert.Equal(Utf8(Build(expectLines, expectBreaks)), saved);
    }

    [Fact]
    public void AppendingAfterALastLineWithoutNewline()
    {
        var (doc, text) = DocFile.Decode(Utf8("a\r\nb\nc"));
        Assert.Equal(Utf8("a\r\nb\nc\nd"), doc.Encode(text + "\nd"));
    }

    [Fact]
    public void UndecodableBytesAreNotLossless()
    {
        // Windows-1252 的 "café"：既不是 UTF-8，也不是合法的 GB18030
        var (doc, _) = DocFile.Decode([0x63, 0x61, 0x66, 0xE9, 0x0A]);
        Assert.False(doc.Lossless);
    }

    [Fact]
    public void TruncatedUtf16IsNotLossless()
    {
        var (doc, _) = DocFile.Decode([0xFF, 0xFE, 0x61, 0x00, 0x62]);
        Assert.False(doc.Lossless);
    }
}

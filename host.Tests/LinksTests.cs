using MdLite;

namespace MdLite.Tests;

public class LinksTests
{
    const string Dir = @"C:\notes\sub";

    [Theory]
    [InlineData("")]
    [InlineData("  ")]
    [InlineData("#标题")] // 文内锚点由网页自己跳转，外壳不处理（以前会打开资源管理器）
    [InlineData("#")]
    [InlineData("?x=1")]
    public void AnchorsAndEmptyLinksAreIgnored(string uri) =>
        Assert.Equal(Links.Kind.None, Links.Parse(uri, Dir).kind);

    [Theory]
    [InlineData("https://example.com/a?b=1#c")]
    [InlineData("HTTP://example.com")]
    [InlineData("mailto:someone@example.com")]
    public void WebLinks(string uri) => Assert.Equal((Links.Kind.Web, uri), Links.Parse(uri, Dir));

    [Theory]
    [InlineData("ms-msdt:/id PCWDiagnostic")]
    [InlineData("search-ms:query=x")]
    [InlineData("javascript:alert(1)")]
    [InlineData("vscode://file/c:/x")]
    public void OtherSchemesNeedConfirmation(string uri) => Assert.Equal(Links.Kind.Scheme, Links.Parse(uri, Dir).kind);

    [Theory]
    [InlineData("a.md", @"C:\notes\sub\a.md")]
    [InlineData("./b%20c.md#heading", @"C:\notes\sub\b c.md")]
    [InlineData("../up.md", @"C:\notes\up.md")]
    [InlineData("img/x.png?raw=1", @"C:\notes\sub\img\x.png")]
    [InlineData(@"C:\Windows\System32\calc.exe", @"C:\Windows\System32\calc.exe")]
    [InlineData("C:/data/report.pdf#page=2", @"C:\data\report.pdf")]
    [InlineData("file:///C:/Windows/System32/calc.exe", @"C:\Windows\System32\calc.exe")]
    [InlineData("file:///C:/a%20b.md", @"C:\a b.md")]
    [InlineData(@"\\server\share\x.md", @"\\server\share\x.md")]
    [InlineData("//server/share/x.md", @"\\server\share\x.md")]
    [InlineData("https://doc.mdlite/img/a%20b.png", @"C:\notes\sub\img\a b.png")]
    [InlineData("mdlite-doc://doc/__res?p=..%2Fcharts%2Ffig.png", @"C:\notes\charts\fig.png")]
    public void LocalPaths(string uri, string expected) => Assert.Equal((Links.Kind.Local, expected), Links.Parse(uri, Dir));

    [Theory]
    [InlineData(@"C:\a\b.exe", "Warn")]
    [InlineData(@"C:\a\B.LNK", "Warn")]
    [InlineData(@"C:\a\run.ps1", "Warn")]
    [InlineData(@"C:\a\model.xlsm", "Warn")]
    [InlineData(@"C:\a\文档.pdf", "None")]
    [InlineData(@"C:\a\data.xlsx", "None")]
    [InlineData(@"C:\a\pic.PNG", "None")]
    [InlineData(@"C:\a\page.html", "Confirm")]
    [InlineData(@"C:\a\archive.zip", "Confirm")]
    [InlineData(@"C:\a\noext", "Confirm")]
    // 测试方法是 public，不能直接用 internal 的枚举做参数，所以用名字比较
    public void RiskByFileType(string path, string expected) => Assert.Equal(expected, Links.RiskOf(path).ToString());

    [Theory]
    [InlineData(@"\\server\share\x.pdf", true)]
    [InlineData(@"C:\x.pdf", false)]
    public void NetworkPaths(string path, bool expected) => Assert.Equal(expected, Links.IsNetworkPath(path));
}

using MdLite;

namespace MdLite.Tests;

public class DocImagesTests : IDisposable
{
    readonly string root = Path.Combine(Path.GetTempPath(), "mdlite-img-tests-" + Guid.NewGuid().ToString("N"));

    public DocImagesTests() => Directory.CreateDirectory(root);

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
        catch
        {
        }
    }

    string Touch(params string[] parts)
    {
        string path = Path.Combine([root, .. parts]);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllBytes(path, [0x89, 0x50, 0x4E, 0x47]);
        return path;
    }

    [Fact]
    public void RelativeAndChineseSubdirectory()
    {
        string noteDir = Path.Combine(root, "notes");
        Directory.CreateDirectory(noteDir);
        string expected = Touch("notes", "示例_配图", "第二页_示意图.png");

        var resolver = new DocImages(noteDir);
        var hit = resolver.Resolve("示例_配图/第二页_示意图.png");

        Assert.NotNull(hit);
        Assert.Equal(expected, hit.Value.FullPath);
        Assert.Equal("image/png", hit.Value.ContentType);
    }

    [Fact]
    public void ParentRelativePathWorks()
    {
        string noteDir = Path.Combine(root, "a", "b");
        Directory.CreateDirectory(noteDir);
        string expected = Touch("a", "charts", "fig1.jpg");

        var resolver = new DocImages(noteDir);
        var hit = resolver.Resolve("../charts/fig1.jpg");

        Assert.NotNull(hit);
        Assert.Equal(expected, hit.Value.FullPath);
        Assert.Equal("image/jpeg", hit.Value.ContentType);
    }

    [Fact]
    public void EncodedAngleBracketQueryAndHashPaths()
    {
        string noteDir = Path.Combine(root, "docs");
        Directory.CreateDirectory(noteDir);
        string spaced = Touch("docs", "a b+c.png");
        string hashDir = Touch("docs", "01#笔记", "图1.webp");

        var resolver = new DocImages(noteDir);

        Assert.Equal(spaced, resolver.Resolve("<a b+c.png>")?.FullPath);
        Assert.Equal(spaced, resolver.Resolve("a%20b%2Bc.png?v=1")?.FullPath);
        Assert.Equal(spaced, resolver.Resolve("a%20b%2Bc.png#center")?.FullPath);
        Assert.Equal(hashDir, resolver.Resolve("01#笔记/图1.webp")?.FullPath);
    }

    [Fact]
    public void AbsoluteLocalAndFileUriWork()
    {
        string noteDir = Path.Combine(root, "docs");
        Directory.CreateDirectory(noteDir);
        string img = Touch("outside", "pic.svg");

        var resolver = new DocImages(noteDir);

        Assert.Equal((img, "image/svg+xml"), resolver.Resolve(img));
        Assert.Equal((img, "image/svg+xml"), resolver.Resolve(img.Replace('\\', '/')));
        Assert.Equal((img, "image/svg+xml"), resolver.Resolve(new Uri(img).AbsoluteUri));
    }

    [Fact]
    public void ObsidianVaultRootAttachmentAndShortestPath()
    {
        // 建立模拟 Obsidian 仓库
        Directory.CreateDirectory(Path.Combine(root, ".obsidian"));
        File.WriteAllText(Path.Combine(root, ".obsidian", "app.json"), """{"attachmentFolderPath":"99-附件"}""");
        string noteDir = Path.Combine(root, "01-笔记", "草稿");
        Directory.CreateDirectory(noteDir);

        string rootRel = Touch("示例_配图", "第二页_示意图.png");
        string attached = Touch("99-附件", "attach.png");
        string deep = Touch("02-图表", "deep_chart.png");

        var resolver = new DocImages(noteDir);

        // 仓库根相对路径（带与不带前导 /）
        Assert.Equal(rootRel, resolver.Resolve("示例_配图/第二页_示意图.png")?.FullPath);
        Assert.Equal(rootRel, resolver.Resolve("/示例_配图/第二页_示意图.png")?.FullPath);
        // 附件目录
        Assert.Equal(attached, resolver.Resolve("attach.png")?.FullPath);
        // 仓库内最短路径匹配
        Assert.Equal(deep, resolver.Resolve("deep_chart.png")?.FullPath);
        // 运行期间新生成的图片也能在未命中刷新后找到
        string later = Touch("02-图表", "new_chart.png");
        Assert.Equal(later, resolver.Resolve("new_chart.png")?.FullPath);
    }

    [Fact]
    public void ObsidianRelativeAttachmentFolderWorks()
    {
        Directory.CreateDirectory(Path.Combine(root, ".obsidian"));
        File.WriteAllText(Path.Combine(root, ".obsidian", "app.json"), """{"attachmentFolderPath":"./assets"}""");
        string noteDir = Path.Combine(root, "notes");
        Directory.CreateDirectory(noteDir);
        string img = Touch("notes", "assets", "local.png");

        var resolver = new DocImages(noteDir);
        Assert.Equal(img, resolver.Resolve("local.png")?.FullPath);
    }

    [Theory]
    [InlineData(@"\\server\share\a.png")]
    [InlineData("//server/share/a.png")]
    [InlineData("file://server/share/a.png")]
    [InlineData("https://example.com/a.png")]
    [InlineData("javascript:alert(1)")]
    public void BlocksNetworkAndExternalSchemes(string raw)
    {
        var resolver = new DocImages(root);
        Assert.Null(resolver.Resolve(raw));
    }

    [Fact]
    public void RejectsNonImageFiles()
    {
        string md = Touch("secret.md");
        string exe = Touch("run.exe");

        var resolver = new DocImages(root);
        Assert.Null(resolver.Resolve("secret.md"));
        Assert.Null(resolver.Resolve(md));
        Assert.Null(resolver.Resolve(exe));
    }

    [Fact]
    public void ExtractsRawPathFromCustomSchemeUrl()
    {
        string raw = "示例_配图/第二页_示意图.png";
        string url = $"mdlite-doc://doc/__res?p={Uri.EscapeDataString(raw)}";
        Assert.Equal(raw, DocImages.ExtractRawPath(url));
        Assert.Equal("img/a b.png", DocImages.ExtractRawPath("https://doc.mdlite/img/a%20b.png"));
    }
}

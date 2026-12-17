using System.Text;
using MdLite;

namespace MdLite.Tests;

// 自动备份和最近打开列表都存在静态路径里，放在同一个测试类中，避免并行测试互相干扰
public sealed class StorageTests : IDisposable
{
    readonly string dir = Path.Combine(Path.GetTempPath(), "mdlite-tests-" + Guid.NewGuid().ToString("N"));

    public StorageTests()
    {
        Backup.Dir = Path.Combine(dir, "backup");
        RecentFiles.FilePath = Path.Combine(dir, "recent.json");
    }

    public void Dispose()
    {
        if (Directory.Exists(dir)) Directory.Delete(dir, true);
    }

    [Fact]
    public void BackupRoundTripsAndIsKeyedByPathIgnoringCase()
    {
        byte[] disk = Encoding.UTF8.GetBytes("old");
        Backup.Save(@"C:\Notes\A.md", disk, "新内容\n第二行");
        var e = Backup.Load(@"c:\notes\a.md");
        Assert.NotNull(e);
        Assert.Equal(@"C:\Notes\A.md", e!.Path);
        Assert.Equal("新内容\n第二行", e.Text);
        Assert.Equal(Backup.Hash(disk), e.DiskHash);
        Assert.Null(Backup.Load(@"C:\Notes\B.md"));
    }

    [Fact]
    public void BackupIsReplacedAndDeleted()
    {
        Backup.Save(@"C:\a.md", [], "v1");
        Backup.Save(@"C:\a.md", [], "v2");
        Backup.Save(@"C:\b.md", [], "x");
        Assert.Equal("v2", Backup.Load(@"C:\a.md")!.Text);
        Assert.Equal(2, Backup.All().Count);
        Backup.Delete(@"C:\a.md");
        Assert.Null(Backup.Load(@"C:\a.md"));
        Assert.Single(Backup.All());
        Assert.Empty(Directory.GetFiles(Backup.Dir, "*.mdlite-tmp"));
    }

    [Fact]
    public void BrokenBackupFilesAreIgnored()
    {
        Directory.CreateDirectory(Backup.Dir);
        File.WriteAllText(Path.Combine(Backup.Dir, "junk.json"), "{ not json");
        Assert.Empty(Backup.All());
    }

    [Fact]
    public void RecentFilesKeepsTenMostRecentWithoutDuplicates()
    {
        Assert.Empty(RecentFiles.Load());
        for (int i = 0; i < 12; i++) RecentFiles.Add($@"C:\n\{i}.md");
        RecentFiles.Add(@"c:\N\5.md"); // 再次打开（大小写不同）：移到最前面
        var list = RecentFiles.Load();
        Assert.Equal(10, list.Count);
        Assert.Equal(@"c:\N\5.md", list[0]);
        Assert.Single(list, p => p.Equals(@"C:\n\5.md", StringComparison.OrdinalIgnoreCase));
        Assert.Equal(@"C:\n\11.md", list[1]);

        RecentFiles.Remove(@"C:\N\11.MD");
        Assert.DoesNotContain(RecentFiles.Load(), p => p.EndsWith(@"\11.md"));
        RecentFiles.Clear();
        Assert.Empty(RecentFiles.Load());
    }
}

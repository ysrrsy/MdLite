using MdLite;

namespace MdLite.Tests;

public sealed class FileSaverTests : IDisposable
{
    readonly string dir = Path.Combine(Path.GetTempPath(), "mdlite-tests-" + Guid.NewGuid().ToString("N"));

    public FileSaverTests() => Directory.CreateDirectory(dir);

    public void Dispose()
    {
        foreach (var f in Directory.GetFiles(dir)) File.SetAttributes(f, FileAttributes.Normal);
        Directory.Delete(dir, true);
    }

    string NewFile(string content)
    {
        string path = Path.Combine(dir, "note.md");
        File.WriteAllText(path, content);
        return path;
    }

    void AssertNoTempFile() => Assert.Empty(Directory.GetFiles(dir, "*.mdlite-tmp"));

    [Fact]
    public void ReplacesTheFile()
    {
        string path = NewFile("old");
        FileSaver.Write(path, "new"u8.ToArray());
        Assert.Equal("new", File.ReadAllText(path));
        AssertNoTempFile();
    }

    [Fact]
    public void CreatesAMissingFile()
    {
        string path = Path.Combine(dir, "gone.md");
        FileSaver.Write(path, "x"u8.ToArray());
        Assert.Equal("x", File.ReadAllText(path));
        AssertNoTempFile();
    }

    [Fact]
    public void ReadOnlyFileFailsWithoutLeavingATempFile()
    {
        string path = NewFile("old");
        File.SetAttributes(path, FileAttributes.ReadOnly);
        Assert.ThrowsAny<Exception>(() => FileSaver.Write(path, "new"u8.ToArray()));
        Assert.Equal("old", File.ReadAllText(path));
        AssertNoTempFile();
    }

    [Fact]
    public void LockedFileFailsWithoutTouchingIt()
    {
        string path = NewFile("old");
        using (new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.None))
            Assert.ThrowsAny<IOException>(() => FileSaver.Write(path, "new"u8.ToArray()));
        Assert.Equal("old", File.ReadAllText(path));
        AssertNoTempFile();
    }
}

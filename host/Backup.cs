using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace MdLite;

/// <summary>
/// 未保存修改的自动备份：有修改时网页隔一会儿把全文发过来，存到 %LOCALAPPDATA%\MdLite\backup。
/// 正常保存或放弃修改时删除；崩溃、断电后留下的备份，下次启动或打开这个文件时提示恢复。
/// </summary>
static class Backup
{
    /// <param name="DiskHash">备份时磁盘上文件内容的哈希，用来判断之后文件是否又被改过</param>
    internal record Entry(string Path, DateTime Time, string DiskHash, string Text);

    internal static string Dir { get; set; } = System.IO.Path.Combine(Program.DataDir, "backup");

    static string FileFor(string path) =>
        System.IO.Path.Combine(Dir, Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(path.ToUpperInvariant())))[..32] + ".json");

    public static string Hash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes));

    public static void Save(string path, byte[] diskBytes, string text)
    {
        Directory.CreateDirectory(Dir);
        FileSaver.Write(FileFor(path), JsonSerializer.SerializeToUtf8Bytes(new Entry(path, DateTime.Now, Hash(diskBytes), text)));
    }

    public static Entry? Load(string path) => Read(FileFor(path));

    public static void Delete(string path)
    {
        try
        {
            File.Delete(FileFor(path));
        }
        catch
        {
        }
    }

    public static List<Entry> All() =>
        Directory.Exists(Dir) ? Directory.GetFiles(Dir, "*.json").Select(Read).OfType<Entry>().OrderBy(e => e.Time).ToList() : [];

    static Entry? Read(string file)
    {
        try
        {
            return File.Exists(file) ? JsonSerializer.Deserialize<Entry>(File.ReadAllBytes(file)) : null;
        }
        catch
        {
            return null;
        }
    }
}

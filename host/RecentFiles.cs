using System.Text.Json;

namespace MdLite;

/// <summary>托盘菜单里的“最近打开”，存在 %LOCALAPPDATA%\MdLite\recent.json。</summary>
static class RecentFiles
{
    const int Max = 10;

    internal static string FilePath { get; set; } = Path.Combine(Program.DataDir, "recent.json");

    public static List<string> Load()
    {
        try
        {
            return JsonSerializer.Deserialize<List<string>>(File.ReadAllText(FilePath)) ?? [];
        }
        catch
        {
            return [];
        }
    }

    public static void Add(string path)
    {
        var list = Load();
        list.RemoveAll(p => string.Equals(p, path, StringComparison.OrdinalIgnoreCase));
        list.Insert(0, path);
        if (list.Count > Max) list.RemoveRange(Max, list.Count - Max);
        Write(list);
    }

    public static void Remove(string path)
    {
        var list = Load();
        if (list.RemoveAll(p => string.Equals(p, path, StringComparison.OrdinalIgnoreCase)) > 0) Write(list);
    }

    public static void Clear() => Write([]);

    static void Write(List<string> list)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(FilePath)!);
            File.WriteAllText(FilePath, JsonSerializer.Serialize(list));
        }
        catch
        {
        }
    }
}

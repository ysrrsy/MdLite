namespace MdLite;

/// <summary>错误日志，写到 %LOCALAPPDATA%\MdLite\error.log。</summary>
static class Log
{
    public static void Error(string what, Exception? ex = null)
    {
        try
        {
            Directory.CreateDirectory(Program.DataDir);
            string file = Path.Combine(Program.DataDir, "error.log");
            if (File.Exists(file) && new FileInfo(file).Length > 200_000) File.Delete(file);
            File.AppendAllText(file, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss}\t{what}{Environment.NewLine}{ex}{Environment.NewLine}");
        }
        catch
        {
        }
    }
}

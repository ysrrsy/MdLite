namespace MdLite;

/// <summary>
/// 保存文件：先写临时文件再替换原文件，避免写到一半出错把原文件弄坏。
/// 无论成功与否，都不会在用户目录里留下临时文件。
/// </summary>
static class FileSaver
{
    const int ErrorSharingViolation = 32;
    const int ErrorLockViolation = 33;

    public static void Write(string path, byte[] bytes)
    {
        string tmp = path + ".mdlite-tmp";
        try
        {
            File.WriteAllBytes(tmp, bytes);
            for (int attempt = 1; ; attempt++)
            {
                try
                {
                    File.Replace(tmp, path, null);
                    return;
                }
                catch (IOException ex) when (IsLocked(ex))
                {
                    // OneDrive、杀毒软件等可能短暂占用文件，稍等再试
                    if (attempt >= 5) throw;
                    Thread.Sleep(100 * attempt);
                }
                catch (IOException)
                {
                    // 原文件已经不在了，或者所在的盘（比如某些网络盘）不支持替换：直接写
                    File.WriteAllBytes(path, bytes);
                    return;
                }
            }
        }
        finally
        {
            try { File.Delete(tmp); } catch { }
        }
    }

    static bool IsLocked(IOException ex) => (ex.HResult & 0xFFFF) is ErrorSharingViolation or ErrorLockViolation;
}

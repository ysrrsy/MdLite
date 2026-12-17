using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;

namespace MdLite;

/// <summary>
/// 单实例：第一个 MdLite 进程常驻后台，之后双击文件启动的进程只负责把路径交给它。
/// </summary>
static class Instance
{
    static readonly string Id = $"MdLite-{Environment.UserName}-{System.Diagnostics.Process.GetCurrentProcess().SessionId}";
    static string MutexName => $@"Local\{Id}";
    static string PipeName => Id;

    [DllImport("user32.dll")]
    static extern bool AllowSetForegroundWindow(int processId);

    /// <summary>
    /// 把请求交给正在运行的实例。没有实例时返回 false。
    /// mode：""＝打开文件，"bg"＝只确保常驻（开机自启），"exit"＝退出常驻进程。
    /// </summary>
    public static bool TrySend(string path, long startedTicks, string mode, int retries = 0)
    {
        for (int i = 0; ; i++)
        {
            if (Mutex.TryOpenExisting(MutexName, out var m))
            {
                m.Dispose();
                try
                {
                    using var pipe = new NamedPipeClientStream(".", PipeName, PipeDirection.Out);
                    pipe.Connect(3000);
                    AllowSetForegroundWindow(-1); // 允许后台实例把新窗口带到前台
                    byte[] msg = Encoding.UTF8.GetBytes($"{startedTicks}\t{mode}\t{path}");
                    pipe.Write(msg);
                    return true;
                }
                catch
                {
                }
            }
            if (i >= retries) return false;
            Thread.Sleep(150);
        }
    }

    public sealed class Server : IDisposable
    {
        readonly Mutex mutex;
        readonly CancellationTokenSource cts = new();
        public event Action<string, long, string>? Request; // 路径、启动时刻、mode（见 TrySend）

        internal Server(Mutex mutex)
        {
            this.mutex = mutex;
            new Thread(Listen) { IsBackground = true, Name = "MdLite pipe" }.Start();
        }

        void Listen()
        {
            while (!cts.IsCancellationRequested)
            {
                try
                {
                    using var pipe = new NamedPipeServerStream(PipeName, PipeDirection.In, 4, PipeTransmissionMode.Byte, PipeOptions.CurrentUserOnly);
                    pipe.WaitForConnection();
                    using var ms = new MemoryStream();
                    pipe.CopyTo(ms);
                    var parts = Encoding.UTF8.GetString(ms.ToArray()).Split('\t', 3);
                    if (parts.Length == 3 && long.TryParse(parts[0], out long ticks))
                        Request?.Invoke(parts[2], ticks, parts[1]);
                }
                catch
                {
                    Thread.Sleep(100);
                }
            }
        }

        public void Dispose()
        {
            cts.Cancel();
            try { mutex.ReleaseMutex(); } catch { }
            mutex.Dispose();
        }
    }

    /// <summary>成为常驻实例。如果已经有别的实例抢先，返回 null。</summary>
    public static Server? StartServer()
    {
        var mutex = new Mutex(true, MutexName, out bool created);
        if (!created)
        {
            mutex.Dispose();
            return null;
        }
        return new Server(mutex);
    }
}

using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Threading;
using System.Threading.Tasks;

internal static class Launcher
{
    private const string Origin = "chrome-extension://hdfbpcihmklpmgffmjdahiabadmkagei/";

    public static int Main(string[] args)
    {
        try
        {
            if (args.Length == 1 && args[0] == "--lock") return HoldCredentialLock();
            if (args.Length == 1 && args[0] == "--protect") return TransformCredentials(true);
            if (args.Length == 1 && args[0] == "--unprotect") return TransformCredentials(false);
            if (args.Length == 2 && args[0] == "--open") return OpenAuthorization(args[1]);
            return args.Length > 0 && args[0] == Origin ? RunHost() : 1;
        }
        catch { return 1; }
    }

    private static int HoldCredentialLock()
    {
        string user = WindowsIdentity.GetCurrent().User.Value;
        using (var mutex = new Mutex(false, @"Local\SiwcTranslateCredentials-" + user))
        {
            bool owns;
            try { owns = mutex.WaitOne(TimeSpan.FromSeconds(35)); }
            catch (AbandonedMutexException) { owns = true; }
            if (!owns) return 1;
            try
            {
                Stream output = Console.OpenStandardOutput();
                output.WriteByte(1);
                output.Flush();
                Console.OpenStandardInput().ReadByte();
                return 0;
            }
            finally { mutex.ReleaseMutex(); }
        }
    }

    private static int TransformCredentials(bool encrypt)
    {
        using (var buffer = new MemoryStream())
        {
            Console.OpenStandardInput().CopyTo(buffer);
            byte[] bytes = buffer.ToArray();
            byte[] result = encrypt
                ? ProtectedData.Protect(bytes, null, DataProtectionScope.CurrentUser)
                : ProtectedData.Unprotect(bytes, null, DataProtectionScope.CurrentUser);
            Console.OpenStandardOutput().Write(result, 0, result.Length);
            return 0;
        }
    }

    private static int OpenAuthorization(string rawUri)
    {
        Uri uri;
        if (!Uri.TryCreate(rawUri, UriKind.Absolute, out uri) ||
            uri.GetLeftPart(UriPartial.Path) != "https://auth.openai.com/api/accounts/authorize") return 1;

        string config = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "vivaldi-path.txt");
        string browser = File.Exists(config) ? File.ReadAllText(config).Trim() : "";
        if (File.Exists(browser))
            Process.Start(new ProcessStartInfo(browser, "\"" + uri.AbsoluteUri + "\"") { UseShellExecute = false });
        else
            Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
        return 0;
    }

    private static int RunHost()
    {
        string directory = AppDomain.CurrentDomain.BaseDirectory;
        string node = File.ReadAllText(Path.Combine(directory, "node-path.txt")).Trim();
        var settings = new ProcessStartInfo(node, "\"" + Path.Combine(directory, "main.mjs") + "\"")
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
        };
        settings.EnvironmentVariables.Remove("NODE_OPTIONS");
        settings.EnvironmentVariables.Remove("NODE_PATH");
        settings.EnvironmentVariables.Remove("NODE_TLS_REJECT_UNAUTHORIZED");
        settings.EnvironmentVariables.Remove("NODE_DEBUG");
        settings.EnvironmentVariables.Remove("NODE_DEBUG_NATIVE");
        settings.EnvironmentVariables["SIWC_HOST_LAUNCHER"] = Path.Combine(directory, "SIWCTranslateHost.exe");
        using (Process child = Process.Start(settings))
        {
            Stream input = Console.OpenStandardInput();
            Stream childInput = child.StandardInput.BaseStream;
            Task.Run(async () =>
            {
                try
                {
                    byte[] inputBuffer = new byte[8192];
                    int read;
                    while ((read = await input.ReadAsync(inputBuffer, 0, inputBuffer.Length)) != 0)
                    {
                        await childInput.WriteAsync(inputBuffer, 0, read);
                        await childInput.FlushAsync();
                    }
                }
                catch (IOException) { }
                finally { childInput.Close(); }
            });
            Stream output = Console.OpenStandardOutput();
            Stream childOutput = child.StandardOutput.BaseStream;
            byte[] buffer = new byte[8192];
            int count;
            while ((count = childOutput.Read(buffer, 0, buffer.Length)) != 0)
            {
                output.Write(buffer, 0, count);
                output.Flush();
            }
            child.WaitForExit();
            return child.ExitCode;
        }
    }
}

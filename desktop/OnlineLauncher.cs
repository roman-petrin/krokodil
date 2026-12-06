using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text.RegularExpressions;
using System.Threading;
using ExternalExceptionAlias = System.Runtime.InteropServices.ExternalException;
using System.Threading.Tasks;
using System.Windows.Forms;

internal static class Launcher
{
    private const string Local = "http://127.0.0.1:8787";
    private static Process server;
    private static Process tunnel;
    private static bool serverLan;
    private static string online;
    private static bool closing;

    [STAThread]
    public static void Main(string[] args)
    {
        bool first;
        using (var instance = new Mutex(true, "Local\\Krokodil-Game-Launcher", out first)) {
            if (!first) {
                MessageBox.Show("Игра уже запущена. Открой окно «Крокодил» на панели задач.", "Крокодил");
                return;
            }
            Run(args);
        }
    }

    private static void Run(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var root = AppDomain.CurrentDomain.BaseDirectory;
        var runtime = Path.Combine(root, "runtime");
        var node = Path.Combine(runtime, "node.exe");
        var script = Path.Combine(root, "app", "server.mjs");
        using (var window = new Form())
        {
            window.Text = "Крокодил";
            window.StartPosition = FormStartPosition.CenterScreen;
            window.FormBorderStyle = FormBorderStyle.FixedSingle;
            window.MaximizeBox = false;
            window.AutoScaleMode = AutoScaleMode.Dpi;
            window.ClientSize = new Size(570, 348);
            window.BackColor = Color.FromArgb(32, 22, 51);
            window.ForeColor = Color.FromArgb(249, 243, 253);
            window.Font = new Font("Segoe UI", 10);
            var title = new Label {
                Text = "Крокодил.", Location = new Point(26, 16), Size = new Size(510, 50),
                Font = new Font("Segoe UI", 24, FontStyle.Bold), ForeColor = Color.FromArgb(216, 250, 112)
            };
            var internet = MakeButton("Играть через интернет", 29, 73, 249, true);
            var lan = MakeButton("Играть по Wi-Fi", 291, 73, 249, false);
            var status = new Label { Text = "Выбери, как друзья будут подключаться.", Location = new Point(29, 129), Size = new Size(511, 55) };
            var url = new TextBox { ReadOnly = true, Location = new Point(29, 196), Size = new Size(511, 27), Text = Local };
            var open = MakeButton("Открыть игру", 29, 233, 249, false);
            var copy = MakeButton("Скопировать адрес", 291, 233, 249, false);
            var detail = new Label {
                Text = "Оставь это окно открытым, пока вы играете.",
                Location = new Point(29, 292), Size = new Size(511, 28), ForeColor = Color.FromArgb(204, 187, 224)
            };
            open.Enabled = copy.Enabled = false;
            open.Click += (sender, eventArgs) => {
                try { Open(url.Text); }
                catch { detail.Text = "Скопируй адрес и открой его в браузере."; }
            };
            copy.Click += (sender, eventArgs) => {
                try { Clipboard.SetText(url.Text); detail.Text = "Адрес скопирован. Для приглашения в комнату скопируй ссылку из игры."; }
                catch (ExternalExceptionAlias) { url.Focus(); url.SelectAll(); }
            };
            bool? mode = null;
            bool starting = false;
            int publicFailures = 0;
            DateTime nextCheck = DateTime.UtcNow;
            var monitor = new System.Windows.Forms.Timer { Interval = 5000 };
            Func<bool, bool, Task> start = async (useInternet, openBrowser) => {
                if (starting || closing) return;
                starting = true;
                mode = useInternet;
                internet.Enabled = lan.Enabled = open.Enabled = copy.Enabled = false;
                status.Text = useInternet ? "Подключаем интернет-ссылку…" : "Запускаем игру по Wi-Fi…";
                try {
                    if (!File.Exists(node) || !File.Exists(script)) throw new Exception("Файлы игры отсутствуют. Переустанови игру.");
                    if (!useInternet) {
                        StopOwned(ref tunnel);
                        online = null;
                        ClearAddress(root);
                    }
                    await EnsureServer(node, script, !useInternet);
                    string address = useInternet ? await EnsureTunnel(root, next => {
                        if (closing || window.IsDisposed) return;
                        window.BeginInvoke((Action)(() => {
                            if (closing || mode != true || online != next) return;
                            url.Text = next;
                            detail.Text = "Адрес обновился. Открой игру и отправь друзьям новую ссылку.";
                        }));
                    }) : LanAddress();
                    if (closing) return;
                    publicFailures = 0;
                    url.Text = address;
                    open.Enabled = true;
                    copy.Enabled = useInternet || address != Local;
                    status.Text = useInternet
                        ? "Ссылка работает. Друзья могут войти по ней без аккаунта ChatGPT."
                        : address == Local ? "Сетевой адрес не найден. Игра доступна на этом ПК."
                        : "Открой этот адрес на устройствах, подключённых к той же Wi-Fi-сети.";
                    try { if (openBrowser) Open(useInternet ? address : Local); }
                    catch { detail.Text = "Нажми «Открыть игру» или вставь адрес в браузер."; }
                } catch (Exception ex) {
                    if (closing) return;
                    WriteDiagnostic(root, "launch-error.txt", ex.Message);
                    ClearAddress(root);
                    status.Text = ex.Message;
                    if (server != null && !server.HasExited) {
                        url.Text = Local;
                        open.Enabled = true;
                    }
                } finally {
                    starting = false;
                    nextCheck = DateTime.UtcNow.AddSeconds(12);
                    if (!closing) internet.Enabled = lan.Enabled = true;
                }
            };
            internet.Click += async (sender, eventArgs) => await start(true, true);
            lan.Click += async (sender, eventArgs) => await start(false, true);
            monitor.Tick += async (sender, eventArgs) => {
                if (starting || closing || !mode.HasValue || DateTime.UtcNow < nextCheck) return;
                nextCheck = DateTime.UtcNow.AddSeconds(12);
                var checkMode = mode.Value;
                if (server == null || server.HasExited || (checkMode && (tunnel == null || tunnel.HasExited || online == null))) {
                    await start(checkMode, false);
                } else if (checkMode) {
                    var checkedAddress = online;
                    bool healthy = await Healthy(checkedAddress);
                    if (starting || closing || mode != checkMode || online != checkedAddress) return;
                    publicFailures = healthy ? 0 : publicFailures+1;
                    if (publicFailures >= 2 && !await Healthy(checkedAddress) && !starting && !closing &&
                        mode == checkMode && online == checkedAddress) {
                        StopOwned(ref tunnel);
                        await start(true, false);
                    }
                }
            };
            window.Shown += async (sender, eventArgs) => {
                ClearAddress(root);
                monitor.Start();
                if (args.Length > 0 && args[0] == "--online") await start(true, Array.IndexOf(args, "--no-browser")<0);
            };
            window.FormClosed += (sender, eventArgs) => {
                closing = true;
                monitor.Dispose();
                ClearAddress(root);
                StopOwned(ref tunnel);
                StopOwned(ref server);
            };
            window.Controls.AddRange(new Control[] { title, internet, lan, status, url, open, copy, detail });
            Application.Run(window);
        }
    }

    private static Button MakeButton(string label, int x, int y, int width, bool primary)
    {
        var button = new Button {
            Text = label, Location = new Point(x, y), Size = new Size(width, 44),
            FlatStyle = FlatStyle.Flat, BackColor = primary ? Color.FromArgb(216, 250, 112) : Color.FromArgb(65, 48, 92),
            ForeColor = primary ? Color.FromArgb(32, 22, 51) : Color.White
        };
        button.FlatAppearance.BorderSize = 0;
        return button;
    }

    private static async Task EnsureServer(string node, string script, bool lan)
    {
        if (server != null && !server.HasExited && serverLan == lan && await Healthy(Local)) return;
        StopOwned(ref server);
        if (await Healthy(Local)) throw new Exception("На порту 8787 уже открыта другая копия игры. Закрой её и повтори.");
        if (closing) throw new OperationCanceledException();
        var settings = new ProcessStartInfo(node, "\"" + script + "\"" + (lan ? "" : " --local")) {
            WorkingDirectory = Path.GetDirectoryName(script), UseShellExecute = false, CreateNoWindow = true
        };
        settings.EnvironmentVariables["PORT"] = "8787";
        settings.EnvironmentVariables["KROKODIL_DB"] = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "rooms.sqlite");
        if (lan) settings.EnvironmentVariables["KROKODIL_LAN_IP"] = new Uri(LanAddress()).Host;
        server = Process.Start(settings);
        serverLan = lan;
        for (var i = 0; i < 25; i++) {
            if (closing || server == null) throw new OperationCanceledException();
            if (server.HasExited) throw new Exception("Сервер игры завершился. Проверь, свободен ли порт 8787.");
            if (await Healthy(Local)) return;
            await Task.Delay(180);
        }
        throw new Exception("Сервер не отвечает.");
    }

    private static async Task<string> EnsureTunnel(string root, Action<string> onAddressChanged)
    {
        if (tunnel != null && !tunnel.HasExited && online != null && await Healthy(online)) return online;
        StopOwned(ref tunnel);
        online = null;
        ClearAddress(root);
        if (closing) throw new OperationCanceledException();
        var binary = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "System32", "OpenSSH", "ssh.exe");
        if (!File.Exists(binary)) throw new Exception("Компонент OpenSSH отсутствует. Доступна игра по Wi-Fi.");
        var knownHosts = Path.Combine(root, "lhr-known-hosts");
        var ready = new TaskCompletionSource<string>();
        var arguments = "-F NUL -T -o ConnectTimeout=8 -o ExitOnForwardFailure=yes -o ServerAliveInterval=20 " +
            "-o ServerAliveCountMax=2 -o BatchMode=yes -o StrictHostKeyChecking=yes -o HostKeyAlgorithms=ssh-ed25519 " +
            "-o IdentityAgent=none -o PubkeyAuthentication=no -o \"UserKnownHostsFile=" + knownHosts + "\" " +
            "-R 80:127.0.0.1:8787 nokey@localhost.run";
        var settings = new ProcessStartInfo(binary, arguments) {
            WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardError = true, RedirectStandardOutput = true
        };
        var p = new Process { StartInfo = settings, EnableRaisingEvents = true };
        DataReceivedEventHandler line = (sender, eventArgs) => {
            var match = Regex.Match(eventArgs.Data ?? "", @"https://[a-z0-9-]+\.(?:app\.)?lhr\.life");
            if (!match.Success) return;
            if (ready.TrySetResult(match.Value)) return;
            if (tunnel != p || online == null || online == match.Value) return;
            online = match.Value;
            WriteDiagnostic(root, "room-address.txt", online);
            onAddressChanged(online);
        };
        p.OutputDataReceived += line;
        p.ErrorDataReceived += line;
        p.Exited += (sender, eventArgs) => {
            ready.TrySetException(new Exception("Служба интернет-ссылки завершилась. Попробуй ещё раз."));
        };
        p.Start();
        tunnel = p;
        p.BeginOutputReadLine();
        p.BeginErrorReadLine();
        if (await Task.WhenAny(ready.Task, Task.Delay(24000)) != ready.Task) {
            StopOwned(ref tunnel);
            throw new Exception("Ссылка не появилась. Повтори запуск через интернет или выбери Wi-Fi.");
        }
        var address = await ready.Task;
        for (var i = 0; i < 15; i++) {
            if (closing || tunnel == null || tunnel.HasExited) throw new OperationCanceledException();
            if (await Healthy(address)) {
                online = address;
                WriteDiagnostic(root, "room-address.txt", online);
                return online;
            }
            await Task.Delay(500);
        }
        StopOwned(ref tunnel);
        throw new Exception("Интернет-ссылка не отвечает. Попробуй снова.");
    }

    private static Task<bool> Healthy(string address)
    {
        return Task.Run(() => {
            var curl = Path.Combine(Environment.SystemDirectory, "curl.exe");
            var settings = new ProcessStartInfo(curl, "--noproxy \"*\" --silent --fail --max-time 3 \"" + address + "/health\"") {
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true
            };
            using (var check = Process.Start(settings)) {
                if (!check.WaitForExit(3800)) { check.Kill(); return false; }
                return check.ExitCode == 0 && check.StandardOutput.ReadToEnd() == "krokodil";
            }
        });
    }

    private static void StopOwned(ref Process p)
    {
        var owned = p;
        p = null;
        if (owned == null) return;
        try {
            if (!owned.HasExited) { owned.Kill(); owned.WaitForExit(1800); }
        } catch (InvalidOperationException) {}
    }

    private static void WriteDiagnostic(string root, string filename, string text)
    {
        try { File.WriteAllText(Path.Combine(root, filename), text); } catch (IOException) {}
        catch (UnauthorizedAccessException) {}
    }

    private static void ClearAddress(string root)
    {
        try { File.Delete(Path.Combine(root, "room-address.txt")); } catch (IOException) {}
        catch (UnauthorizedAccessException) {}
    }

    private static string LanAddress()
    {
        foreach (var adapter in NetworkInterface.GetAllNetworkInterfaces()) {
            if (adapter.OperationalStatus != OperationalStatus.Up || adapter.NetworkInterfaceType == NetworkInterfaceType.Loopback ||
                adapter.GetIPProperties().GatewayAddresses.Count == 0) continue;
            foreach (var ip in adapter.GetIPProperties().UnicastAddresses) {
                if (ip.Address.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(ip.Address))
                    return "http://" + ip.Address + ":8787";
            }
        }
        return Local;
    }

    private static void Open(string url)
    {
        // Use the user's normal browser so the invitation and shared origin match.
        Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
    }
}


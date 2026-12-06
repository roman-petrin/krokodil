using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Threading.Tasks;
using System.Windows.Forms;

internal static class Launcher
{
    private const string Site = "https://krokodil-igra.ovoidjasmine16.chatgpt.site";
    private const string Local = "http://localhost:8787";
    private static Process server;

    [STAThread]
    public static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var root = AppDomain.CurrentDomain.BaseDirectory;
        var node = Path.Combine(root, "runtime", "node.exe");
        var script = Path.Combine(root, "app", "server.mjs");
        var canHost = File.Exists(node) && File.Exists(script);

        using (var window = new Form())
        {
            window.Text = "Крокодил";
            window.StartPosition = FormStartPosition.CenterScreen;
            window.FormBorderStyle = FormBorderStyle.FixedSingle;
            window.MaximizeBox = false;
            window.AutoScaleMode = AutoScaleMode.Dpi;
            window.ClientSize = new Size(515, 328);
            window.BackColor = Color.FromArgb(32, 22, 51);
            window.ForeColor = Color.FromArgb(249, 243, 253);
            window.Font = new Font("Segoe UI", 10);
            var title = new Label {
                Text="Крокодил.", Location=new Point(26,18), Size=new Size(460,50),
                Font=new Font("Segoe UI",24,FontStyle.Bold), ForeColor=Color.FromArgb(216,250,112)
            };
            var intro = new Label {
                Text="Подключитесь к серверу или откройте ссылку комнаты",
                Location=new Point(29,76), Size=new Size(459,26)
            };
            var address = new TextBox {
                Text=canHost ? Local : Site, Location=new Point(29,108), Size=new Size(459,30)
            };
            var connect = Button("Подключиться", 29, 151, 207, true);
            var host = Button("Запустить сервер на ПК", 246, 151, 242, false);
            host.Enabled=canHost;
            var status = new TextBox {
                Multiline=true,ReadOnly=true,BorderStyle=BorderStyle.None,
                BackColor=window.BackColor,ForeColor=Color.FromArgb(217,200,238),
                Location=new Point(29,209),Size=new Size(459,95),
                Text=canHost ? "Для игры с друзьями в одной сети запустите сервер на одном компьютере."
                    : "Локальный сервер доступен в полном архиве игры."
            };
            connect.Click+=(sender,args)=>{
                try { Open(address.Text.Trim()); }
                catch (Exception ex) { status.Text=ex.Message; }
            };
            host.Click+=async (sender,args)=>{
                host.Enabled=false;
                try {
                    var ownedServer=server;
                    if(!await Healthy()){
                        var start=new ProcessStartInfo(node, "\""+script+"\""){
                            WorkingDirectory=Path.GetDirectoryName(script), UseShellExecute=false, CreateNoWindow=true
                        };
                        start.EnvironmentVariables["PORT"]="8787";
                        ownedServer=Process.Start(start);
                        server=ownedServer;
                        for(var i=0;i<32;i++){
                            if(await Healthy()) break;
                            if(ownedServer.HasExited) throw new Exception("Сервер завершился. Проверьте, свободен ли порт 8787.");
                            await Task.Delay(175);
                        }
                    }
                    if(!await Healthy()) throw new Exception("Сервер не ответил на порту 8787.");
                    address.Text=Local;
                    var links=LanAddresses();
                    status.Text="Сервер работает, пока открыто это окно.\r\nДрузьям в вашей сети: "+(links.Length==0?Local:links);
                    Open(Local);
                } catch (Exception ex) { status.Text=ex.Message; }
                finally { if(!window.IsDisposed) host.Enabled=true; }
            };
            window.FormClosed+=(sender,args)=>{
                try { if(server!=null && !server.HasExited) server.Kill(); } catch(InvalidOperationException){}
            };
            window.Controls.AddRange(new Control[]{title,intro,address,connect,host,status});
            window.AcceptButton=connect;
            Application.Run(window);
        }
    }
    private static Button Button(string label,int x,int y,int width,bool main)
    {
        var button=new Button {
            Text=label,Location=new Point(x,y),Size=new Size(width,42),
            FlatStyle=FlatStyle.Flat, BackColor=main ? Color.FromArgb(216,250,112) : Color.FromArgb(65,48,92),
            ForeColor=main ? Color.FromArgb(32,22,51) : Color.White
        };
        button.FlatAppearance.BorderSize=0;
        return button;
    }
    private static string LanAddresses()
    {
        foreach(var adapter in NetworkInterface.GetAllNetworkInterfaces()){
            if(adapter.OperationalStatus!=OperationalStatus.Up || adapter.NetworkInterfaceType==NetworkInterfaceType.Loopback ||
                adapter.GetIPProperties().GatewayAddresses.Count==0) continue;
            foreach(var ip in adapter.GetIPProperties().UnicastAddresses)
                if(ip.Address.AddressFamily==AddressFamily.InterNetwork && !IPAddress.IsLoopback(ip.Address))
                    return "http://"+ip.Address+":8787";
        }
        return "";
    }
    private static async Task<bool> Healthy()
    {
        try {
            using(var client=new WebClient()){
                client.Proxy=null;
                return await client.DownloadStringTaskAsync(Local+"/health")=="krokodil";
            }
        }catch(WebException){return false;}
    }
    private static void Open(string text)
    {
        Uri url;
        if(!Uri.TryCreate(text,UriKind.Absolute,out url) || (url.Scheme!="http" && url.Scheme!="https") ||
            !string.IsNullOrEmpty(url.UserInfo) || url.AbsoluteUri.IndexOf('"')>=0)
            throw new ArgumentException("Укажите ссылку, начинающуюся с http:// или https://.");
        var edge=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
            "Microsoft","Edge","Application","msedge.exe");
        if(File.Exists(edge)){
            Process.Start(new ProcessStartInfo(edge,"--app=\""+url.AbsoluteUri+"\""){UseShellExecute=false});
        }else Process.Start(new ProcessStartInfo(url.AbsoluteUri){UseShellExecute=true});
    }
}


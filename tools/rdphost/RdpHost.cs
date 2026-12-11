// RdpHost - hosts Microsoft's RDP ActiveX control (mstscax.dll, the engine behind mstsc.exe: NLA/CredSSP, clipboard,
// audio, dynamic resolution) in a borderless window OWNED by Maroshell's main window and positioned over the RDP pane.
// (A WS_CHILD window cannot be used: Chromium's GPU compositor paints over foreign child windows.)
// Protocol: JSON lines. stdin <- {"cmd":"connect"|"bounds"|"show"|"hide"|"focus"|"close", ...}   stdout -> {"ev":...}
// Written for the C# 5 compiler that ships with Windows (.NET Framework 4.x) so no SDK is needed to build it.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[ComImport, Guid("c1e6743a-41c1-4a74-832a-0dd06c1c7a0e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMsTscNonScriptable
{
    void put_ClearTextPassword([MarshalAs(UnmanagedType.BStr)] string pwd);
}

class RdpAx : AxHost
{
    public RdpAx(string clsid) : base(clsid) { }
    public object Ocx { get { return GetOcx(); } }
}

class HostForm : Form
{
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetWindowLongPtr(IntPtr h, int idx, IntPtr val);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hgt, uint flags);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr SetFocus(IntPtr h);
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);

    const int GWLP_HWNDPARENT = -8; // for a top-level window this sets the OWNER
    const uint SWP_NOZORDER = 0x4, SWP_NOACTIVATE = 0x10;

    readonly IntPtr parent;
    readonly JavaScriptSerializer js = new JavaScriptSerializer();
    readonly StreamWriter output;
    readonly object outLock = new object();
    RdpAx ax; object ocx;
    bool allowVisible, started, disconnectedSent, connectedSent;
    int lastReason = -1, lastExt = 0, curW = 800, curH = 600;
    System.Windows.Forms.Timer poll, resizeDebounce, parentWatch;

    public HostForm(IntPtr parent, StreamWriter output)
    {
        this.parent = parent; this.output = output;
        FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual;
        BackColor = Color.Black; Size = new Size(640, 480);
        IntPtr h = Handle; // force creation, then make Maroshell's window our owner (stays above it, hides when it minimizes)
        SetWindowLongPtr(h, GWLP_HWNDPARENT, parent);
        parentWatch = new System.Windows.Forms.Timer { Interval = 1000 };
        parentWatch.Tick += delegate { if (!IsWindow(this.parent)) Close(); };
        parentWatch.Start();
    }

    protected override void SetVisibleCore(bool value) { base.SetVisibleCore(allowVisible && value); }

    public void Emit(Dictionary<string, object> d)
    {
        lock (outLock) { try { output.WriteLine(js.Serialize(d)); } catch { } }
    }
    void Ev(string ev, string key, object val)
    {
        var d = new Dictionary<string, object>(); d["ev"] = ev; if (key != null) d[key] = val; Emit(d);
    }
    static string Str(Dictionary<string, object> m, string k) { object v; return m.TryGetValue(k, out v) && v != null ? v.ToString() : ""; }
    static int Int(Dictionary<string, object> m, string k, int def) { object v; int r; return m.TryGetValue(k, out v) && v != null && int.TryParse(v.ToString(), out r) ? r : def; }

    public void Handle1(string line)
    {
        Dictionary<string, object> m;
        try { m = js.Deserialize<Dictionary<string, object>>(line); } catch { return; }
        switch (Str(m, "cmd"))
        {
            case "connect": DoConnect(m); break;
            case "bounds": SetBounds2(Int(m, "x", 0), Int(m, "y", 0), Int(m, "w", 640), Int(m, "h", 480), Str(m, "visible") != "False" && Str(m, "visible") != "false"); break;
            case "show": ShowWindow(Handle, 8); break;
            case "hide": ShowWindow(Handle, 0); break;
            case "focus": try { SetFocus(ax != null ? ax.Handle : Handle); } catch { } break;
            case "close": Close(); break;
        }
    }

    void SetBounds2(int x, int y, int w, int h, bool visible)
    {
        if (w < 50) w = 50; if (h < 50) h = 50;
        SetWindowPos(Handle, IntPtr.Zero, x, y, w, h, SWP_NOZORDER | SWP_NOACTIVATE);
        allowVisible = true;
        ShowWindow(Handle, visible ? 8 : 0);
        if (w != curW || h != curH)
        {
            curW = w; curH = h;
            if (resizeDebounce == null) { resizeDebounce = new System.Windows.Forms.Timer { Interval = 350 }; resizeDebounce.Tick += delegate { resizeDebounce.Stop(); Resize2(); }; }
            resizeDebounce.Stop(); resizeDebounce.Start();
        }
    }

    void Resize2()
    {
        if (ocx == null) return;
        try { dynamic o = ocx; if ((int)o.Connected == 1) o.UpdateSessionDisplaySettings((uint)curW, (uint)curH, (uint)0, (uint)0, (uint)0, (uint)100, (uint)100); } catch { }
    }

    // The newest registered control is not always instantiable (e.g. v13 on some builds), so try newest -> oldest.
    bool CreateControl2(out string error)
    {
        error = "";
        for (int v = 13; v >= 9; v--)
        {
            RdpAx cand = null;
            try
            {
                Type t = Type.GetTypeFromProgID("MsTscAx.MsTscAx." + v);
                if (t == null) continue;
                cand = new RdpAx(t.GUID.ToString()); cand.Dock = DockStyle.Fill;
                Controls.Add(cand); cand.CreateControl();
                object oc = cand.Ocx; if (oc == null) throw new InvalidOperationException("no control");
                dynamic probe = oc; object adv = probe.AdvancedSettings9; // needs the v9+ interfaces
                ax = cand; ocx = oc; return true;
            }
            catch (Exception e)
            {
                error = e.GetBaseException().Message;
                try { if (cand != null) { Controls.Remove(cand); cand.Dispose(); } } catch { }
            }
        }
        return false;
    }

    void DoConnect(Dictionary<string, object> m)
    {
        try
        {
            curW = Int(m, "w", 1024); curH = Int(m, "h", 768);
            string cerr;
            if (!CreateControl2(out cerr)) { Fail("The Microsoft RDP ActiveX control (mstscax.dll, v9+) could not be started on this PC. " + cerr); return; }
            dynamic o = ocx;
            string user = Str(m, "user"), domain = Str(m, "domain");
            int bs = user.IndexOf('\\');
            if (bs > 0 && domain == "") { domain = user.Substring(0, bs); user = user.Substring(bs + 1); }
            o.Server = Str(m, "host");
            if (user != "") o.UserName = user;
            if (domain != "") o.Domain = domain;
            o.DesktopWidth = curW; o.DesktopHeight = curH;
            try { o.ColorDepth = 32; } catch { }
            dynamic adv = o.AdvancedSettings9;
            adv.RDPPort = Int(m, "port", 3389);
            try { adv.EnableCredSspSupport = true; } catch { }
            try { adv.SmartSizing = true; } catch { }
            try { adv.EnableAutoReconnect = true; } catch { }
            try { adv.RedirectClipboard = true; } catch { }
            try { adv.BitmapPeristence = 1; } catch { }
            try { adv.PerformanceFlags = 0; } catch { }
            string pw = Str(m, "password");
            if (pw != "") ((IMsTscNonScriptable)ocx).put_ClearTextPassword(pw);
            Hook(ocx);
            ax.Enter += delegate { Ev("focus", null, null); };
            started = true;
            Ev("state", "state", "connecting");
            o.Connect();
            poll = new System.Windows.Forms.Timer { Interval = 400 };
            poll.Tick += delegate { Poll(); };
            poll.Start();
        }
        catch (Exception e) { Fail(e.GetBaseException().Message); }
    }

    void Hook(object o)
    {
        // Best effort: COM events give us the exact disconnect reason. State polling below is the safety net.
        try
        {
            Guid iid = new Guid("336D5562-EFA8-482E-8CB3-C5C0FC7A7DB6");
            ComEventsHelper.Combine(o, iid, 4, new Action<int>(delegate(int reason) { lastReason = reason; try { dynamic d = ocx; lastExt = (int)d.ExtendedDisconnectReason; } catch { } SendDisconnected(); }));
        }
        catch { }
    }

    void Poll()
    {
        if (!started || ocx == null) return;
        int c;
        try { dynamic o = ocx; c = (int)o.Connected; } catch { return; }
        if (c == 1 && !connectedSent) { connectedSent = true; disconnectedSent = false; Ev("state", "state", "connected"); Resize2(); }
        else if (c == 0 && (connectedSent || sawConnecting)) { SendDisconnected(); }
        else if (c == 2) sawConnecting = true;
    }
    bool sawConnecting;

    void SendDisconnected()
    {
        if (disconnectedSent) return;
        disconnectedSent = true; connectedSent = false; sawConnecting = false;
        string text = "";
        try { dynamic o = ocx; text = (string)o.GetErrorDescription((uint)(lastReason < 0 ? 0 : lastReason), (uint)lastExt); } catch { }
        var d = new Dictionary<string, object>(); d["ev"] = "state"; d["state"] = "disconnected"; d["reason"] = lastReason; d["text"] = text; Emit(d);
        lastReason = -1;
    }

    void Fail(string msg)
    {
        var d = new Dictionary<string, object>(); d["ev"] = "state"; d["state"] = "failed"; d["text"] = msg; Emit(d);
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        try { if (poll != null) poll.Stop(); dynamic o = ocx; if (ocx != null && (int)o.Connected != 0) o.Disconnect(); } catch { }
        base.OnFormClosed(e);
    }
}

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        try { HostForm.SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { } // per-monitor v2, same as Electron, required to parent across processes
        long parent = 0;
        for (int i = 0; i + 1 < args.Length; i++) if (args[i] == "--parent") long.TryParse(args[i + 1], out parent);
        if (parent == 0) return;
        var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)); output.AutoFlush = true;
        Application.EnableVisualStyles();
        var form = new HostForm(new IntPtr(parent), output);
        var reader = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
        var t = new Thread(delegate ()
        {
            string line;
            try { while ((line = reader.ReadLine()) != null) { string l = line; try { form.BeginInvoke(new Action(delegate { form.Handle1(l); })); } catch { return; } } }
            catch { }
            try { form.BeginInvoke(new Action(delegate { form.Close(); })); } catch { }
        });
        t.IsBackground = true; t.Start();
        var ready = new Dictionary<string, object>(); ready["ev"] = "ready"; form.Emit(ready);
        Application.Run(form);
    }
}

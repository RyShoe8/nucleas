// Read-only, event-driven fullscreen observer. No screenshots or process titles are collected.
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;
class ScreenState {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int left, top, right, bottom; }
  [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int size; public RECT monitor, work; public uint flags; }
  delegate void Hook(IntPtr h, uint ev, IntPtr window, int obj, int child, uint thread, uint time);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int max);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr window);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out RECT rect);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
  [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr mod, Hook callback, uint process, uint thread, uint flags);
  [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  static Hook callback;
  static bool? last;
  static IntPtr lastForeground;
  static Timer timer = new Timer();
  static bool CanSuppress(string name, bool minimized, bool maximized) {
    // Explorer's wallpaper host can become foreground when the last app minimizes.
    // It fills the monitor but is not a fullscreen game or presentation.
    return !minimized && !maximized && name != "WorkerW" && name != "Progman"
      && name != "Shell_TrayWnd" && name != "Shell_SecondaryTrayWnd";
  }
  static void Check() {
    timer.Stop();
    var win = GetForegroundWindow(); RECT rect;
    var name = new StringBuilder(256); GetClassName(win, name, name.Capacity);
    var info = new MONITORINFO(); info.size = Marshal.SizeOf(info);
    bool full = win != IntPtr.Zero && win != GetShellWindow() && CanSuppress(name.ToString(), IsIconic(win), IsZoomed(win)) && GetWindowRect(win, out rect) && GetMonitorInfo(MonitorFromWindow(win, 2), ref info)
      && rect.left <= info.monitor.left && rect.top <= info.monitor.top && rect.right >= info.monitor.right && rect.bottom >= info.monitor.bottom;
    // A new foreground window can overtake the bar even when both windows are
    // topmost. Ignore movement within the same window and keep handles local.
    if (last != full || (!full && win != lastForeground)) {
      Console.WriteLine(full ? "FULL" : "NORMAL");
      Console.Out.Flush();
    }
    last = full;
    lastForeground = win;
  }
  [STAThread] static void Main(string[] args) {
    if (args.Length == 1 && args[0] == "--self-test") {
      foreach (string name in new[] { "WorkerW", "Progman", "Shell_TrayWnd", "Shell_SecondaryTrayWnd" })
        if (CanSuppress(name, false, false)) throw new Exception("Desktop shell must not suppress the bar: " + name);
      if (CanSuppress("Chrome_WidgetWin_1", true, false) || CanSuppress("Chrome_WidgetWin_1", false, true)) throw new Exception("Minimized/maximized windows are not fullscreen");
      if (!CanSuppress("GameWindow", false, false)) throw new Exception("Fullscreen game detection must remain enabled");
      Console.WriteLine("Fullscreen classification checks passed"); return;
    }
    SetProcessDPIAware(); timer.Interval = 180; timer.Tick += (s,e) => Check();
    callback = (h,ev,w,obj,c,t,time) => { if (ev == 3 || w == GetForegroundWindow()) { timer.Stop(); timer.Start(); } };
    var foreground = SetWinEventHook(3,3,IntPtr.Zero,callback,0,0,0);
    var movement = SetWinEventHook(0x800B,0x800B,IntPtr.Zero,callback,0,0,0);
    Check(); Application.Run(); UnhookWinEvent(foreground); UnhookWinEvent(movement);
  }
}

// Read-only, event-driven fullscreen observer. No screenshots or process titles are collected.
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
class ScreenState {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int left, top, right, bottom; }
  [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int size; public RECT monitor, work; public uint flags; }
  delegate void Hook(IntPtr h, uint ev, IntPtr window, int obj, int child, uint thread, uint time);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out RECT rect);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
  [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr mod, Hook callback, uint process, uint thread, uint flags);
  [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  static Hook callback;
  static bool? last;
  static Timer timer = new Timer();
  static void Check() {
    timer.Stop();
    var win = GetForegroundWindow(); RECT rect;
    var info = new MONITORINFO(); info.size = Marshal.SizeOf(info);
    bool full = win != IntPtr.Zero && win != GetShellWindow() && GetWindowRect(win, out rect) && GetMonitorInfo(MonitorFromWindow(win, 2), ref info)
      && rect.left <= info.monitor.left && rect.top <= info.monitor.top && rect.right >= info.monitor.right && rect.bottom >= info.monitor.bottom;
    if (last != full) { last = full; Console.WriteLine(full ? "FULL" : "NORMAL"); Console.Out.Flush(); }
  }
  [STAThread] static void Main() {
    SetProcessDPIAware(); timer.Interval = 180; timer.Tick += (s,e) => Check();
    callback = (h,ev,w,obj,c,t,time) => { if (ev == 3 || w == GetForegroundWindow()) { timer.Stop(); timer.Start(); } };
    var foreground = SetWinEventHook(3,3,IntPtr.Zero,callback,0,0,0);
    var movement = SetWinEventHook(0x800B,0x800B,IntPtr.Zero,callback,0,0,0);
    Check(); Application.Run(); UnhookWinEvent(foreground); UnhookWinEvent(movement);
  }
}

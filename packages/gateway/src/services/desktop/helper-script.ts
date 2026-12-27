/**
 * The part of desktop control that runs in Windows PowerShell.
 *
 * It reads and presses controls through UI Automation, the interface screen
 * readers use, so a button is pressed by identity and not by screen position.
 * One JSON request per line in, one JSON reply per line out. It holds no rules:
 * every decision is made in guard.ts before a request is sent.
 *
 * Plain PowerShell 5.1, so there is nothing to install. No backticks and no
 * dollar-brace in the script, because it lives in a template string.
 */
export const HELPER_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$utf8 = New-Object System.Text.UTF8Encoding($false)
$out = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8)
$out.AutoFlush = $true
$in = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Drawing
Add-Type -ReferencedAssemblies System.Drawing, UIAutomationClient, UIAutomationTypes, UIAutomationProvider, WindowsBase -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
public static class Leo {
  delegate bool EnumProc(IntPtr h, IntPtr p);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct LASTINPUT { public uint size, time; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSE { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEY { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSE m; [FieldOffset(0)] public KEY k; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumProc f, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] i, int size);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUT i);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [StructLayout(LayoutKind.Sequential)] struct BITMAPINFO { public int size, width, height; public short planes, bits; public int compression, image, xppm, yppm, used, important, colors; }
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc, ref BITMAPINFO i, uint use, out IntPtr bits, IntPtr section, uint offset);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT v, int s);
  static uint lastOwn = 0;
  public class Win { public long Handle; public uint Pid; public string Title; public bool Minimized; }
  [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
  public static void Init() {
    try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { }
    // Loads what makes classic Windows controls readable. It looks at who calls it and fails for a
    // script, and then every control is a nameless "pane", password boxes included.
    System.Windows.Automation.ClientSettings.RegisterClientSideProviders(new System.Windows.Automation.ClientSideProviderDescription[0]);
  }
  /** Asks the box itself, so this holds even when an app describes its controls badly. */
  public static bool IsPasswordBox(int handle) {
    if (handle == 0) return false;
    var h = new IntPtr(handle); var c = new StringBuilder(200); GetClassName(h, c, 200);
    return c.ToString().ToUpperInvariant().Contains("EDIT") && (GetWindowLong(h, -16) & 0x20) != 0;
  }
  public static List<Win> Windows() {
    var list = new List<Win>();
    EnumWindows((h, p) => {
      if (!IsWindowVisible(h)) return true;
      var t = new StringBuilder(300); GetWindowText(h, t, 300);
      if (t.Length == 0 || (GetWindowLong(h, -20) & 0x80) != 0) return true;
      int cloaked; DwmGetWindowAttribute(h, 14, out cloaked, 4);
      if (cloaked != 0) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      var c = new StringBuilder(100); GetClassName(h, c, 100);
      if (c.ToString() == "ApplicationFrameWindow") {
        uint host = pid, inner = 0;
        EnumChildWindows(h, (k, q) => { uint x; GetWindowThreadProcessId(k, out x); if (x != host) { inner = x; return false; } return true; }, IntPtr.Zero);
        if (inner != 0) pid = inner;
      }
      list.Add(new Win { Handle = h.ToInt64(), Pid = pid, Title = t.ToString(), Minimized = IsIconic(h) });
      return true;
    }, IntPtr.Zero);
    return list;
  }
  /** Open menus and drop-downs: windows of their own, without a title or marked as a tool. */
  public static List<long> Popups(long handle) {
    var list = new List<long>(); var top = new IntPtr(handle);
    uint pid; uint thread = GetWindowThreadProcessId(top, out pid);
    EnumWindows((h, p) => {
      uint other; if (GetWindowThreadProcessId(h, out other) != thread || other != pid || h == top || !IsWindowVisible(h)) return true;
      RECT r; GetWindowRect(h, out r); if (r.R - r.L < 8 || r.B - r.T < 8) return true;
      var t = new StringBuilder(4); GetWindowText(h, t, 4);
      var c = new StringBuilder(100); GetClassName(h, c, 100); var name = c.ToString();
      if (t.Length > 0 && name != "#32768" && (GetWindowLong(h, -20) & 0x80) == 0) return true;
      int cloaked; DwmGetWindowAttribute(h, 14, out cloaked, 4); if (cloaked != 0) return true;
      if (name.StartsWith("tooltips_") || name.Contains("IME")) return true;
      list.Add(h.ToInt64()); return list.Count < 5;
    }, IntPtr.Zero);
    return list;
  }
  static bool Same(IntPtr a, IntPtr b) { return a != IntPtr.Zero && GetAncestor(a, 3) == GetAncestor(b, 3); }
  /** An open menu belongs to its app: bringing the main window forward would close it. */
  public static bool IsFront(long h) {
    var front = GetForegroundWindow();
    return Same(front, new IntPtr(h)) || Popups(h).Contains(front.ToInt64());
  }
  public static bool Front(long handle) {
    var h = new IntPtr(handle);
    if (IsIconic(h)) ShowWindow(h, 9);
    for (int i = 0; i < 5 && !IsFront(handle); i++) {
      // Windows only lets a program that just had input change the front window.
      if (i > 0) { KeyEvent(0x12, false); KeyEvent(0x12, true); }
      SetForegroundWindow(h); System.Threading.Thread.Sleep(120);
    }
    return IsFront(handle);
  }
  /** Milliseconds since the person last used mouse or keyboard, not counting our own input. */
  public static long UserIdle() {
    var i = new LASTINPUT(); i.size = 8; GetLastInputInfo(ref i);
    if (i.time <= lastOwn) return long.MaxValue;
    return unchecked((uint)Environment.TickCount - i.time);
  }
  static void Send(params INPUT[] i) {
    if (SendInput((uint)i.Length, i, Marshal.SizeOf(typeof(INPUT))) != i.Length) throw new Exception("Windows did not accept the input.");
    System.Threading.Thread.Sleep(4); lastOwn = unchecked((uint)Environment.TickCount);
  }
  public static void KeyEvent(ushort vk, bool up) {
    var i = new INPUT(); i.type = 1; i.u.k.vk = vk; i.u.k.flags = up ? 2u : 0u;
    if ((vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E) i.u.k.flags |= 1;
    Send(i);
  }
  public static void TypeText(string s) {
    foreach (char c in s) {
      if (c == '\n') { KeyEvent(0x0D, false); KeyEvent(0x0D, true); continue; }
      if (c == '\t') { KeyEvent(0x09, false); KeyEvent(0x09, true); continue; }
      var down = new INPUT(); down.type = 1; down.u.k.scan = c; down.u.k.flags = 4; var up = down; up.u.k.flags = 6; Send(down, up);
    }
  }
  public static bool Over(long h, int x, int y) {
    var p = new POINT(); p.X = x; p.Y = y; var at = GetAncestor(WindowFromPoint(p), 2);
    return Same(at, new IntPtr(h)) || Popups(h).Contains(at.ToInt64());
  }
  static void Button(uint f, int data) { var i = new INPUT(); i.type = 0; i.u.m.flags = f; i.u.m.data = unchecked((uint)data); Send(i); }
  static void MoveTo(int x, int y) { SetCursorPos(x, y); var i = new INPUT(); i.type = 0; i.u.m.flags = 1; Send(i); }
  public static void Click(int x, int y, string kind) {
    // Apps that draw their own buttons miss a click without a short rest on the spot and a hold.
    MoveTo(x - 2, y); System.Threading.Thread.Sleep(40); MoveTo(x, y); System.Threading.Thread.Sleep(120);
    uint down = kind == "right" ? 8u : 2u;
    for (int i = 0; i < (kind == "double" ? 2 : 1); i++) {
      if (i > 0) System.Threading.Thread.Sleep(80);
      Button(down, 0); System.Threading.Thread.Sleep(50); Button(down * 2, 0);
    }
  }
  public static void Drag(int x, int y, int x2, int y2) {
    MoveTo(x, y); System.Threading.Thread.Sleep(80); Button(2, 0);
    try { for (int s = 1; s <= 20; s++) { MoveTo(x + (x2 - x) * s / 20, y + (y2 - y) * s / 20); System.Threading.Thread.Sleep(15); } System.Threading.Thread.Sleep(80); }
    finally { Button(4, 0); }
  }
  public static void Wheel(int x, int y, int notches) { MoveTo(x, y); Button(0x800, notches * 120); }
  /** What the person sees of the window, without the invisible resize border. */
  public static RECT Bounds(long handle) {
    RECT r; var h = new IntPtr(handle);
    if (DwmGetWindowAttribute(h, 9, out r, 16) != 0) GetWindowRect(h, out r);
    return r;
  }
  /** The window with its open menus on top. Windows of other apps are never in the picture. */
  public static Bitmap Picture(long handle) {
    var b = Bounds(handle); var main = Draw(handle);
    using (var g = Graphics.FromImage(main)) foreach (var h in Popups(handle)) {
      var r = Bounds(h); using (var menu = Draw(h)) {
        var part = Filled(menu); if (part.IsEmpty) continue;
        g.DrawImage(menu, new Rectangle(r.L - b.L + part.X, r.T - b.T + part.Y, part.Width, part.Height), part, GraphicsUnit.Pixel);
      }
    }
    return main;
  }
  /**
   * The part with something in it. A menu can be a see-through window as big as the app, and
   * Windows draws the see-through part black.
   */
  static Rectangle Filled(Bitmap m) {
    var data = m.LockBits(new Rectangle(0, 0, m.Width, m.Height), System.Drawing.Imaging.ImageLockMode.ReadOnly, System.Drawing.Imaging.PixelFormat.Format32bppRgb);
    var row = new int[m.Width]; int x1 = m.Width, y1 = m.Height, x2 = -1, y2 = -1;
    for (int y = 0; y < m.Height; y++) {
      Marshal.Copy(new IntPtr(data.Scan0.ToInt64() + (long)y * data.Stride), row, 0, m.Width);
      for (int x = 0; x < m.Width; x++) if ((row[x] & 0xFFFFFF) != 0) { if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; y2 = y; }
    }
    m.UnlockBits(data);
    return x2 < 0 ? Rectangle.Empty : Rectangle.FromLTRB(x1, y1, x2 + 1, y2 + 1);
  }
  static Bitmap Draw(long handle) {
    var h = new IntPtr(handle); RECT full; GetWindowRect(h, out full); var b = Bounds(handle);
    int w = Math.Max(1, full.R - full.L), t = Math.Max(1, full.B - full.T);
    var info = new BITMAPINFO(); info.size = 40; info.width = w; info.height = -t; info.planes = 1; info.bits = 32;
    IntPtr bits, dc = CreateCompatibleDC(IntPtr.Zero), dib = CreateDIBSection(dc, ref info, 0, out bits, IntPtr.Zero, 0);
    var old = SelectObject(dc, dib);
    try {
      if (!PrintWindow(h, dc, 2)) throw new Exception("Windows could not draw that window.");
      using (var whole = new Bitmap(w, t, w * 4, System.Drawing.Imaging.PixelFormat.Format32bppRgb, bits)) {
        var area = Rectangle.Intersect(new Rectangle(b.L - full.L, b.T - full.T, b.R - b.L, b.B - b.T), new Rectangle(0, 0, w, t));
        var copy = new Bitmap(area.Width, area.Height, System.Drawing.Imaging.PixelFormat.Format32bppRgb);
        using (var g = Graphics.FromImage(copy)) g.DrawImage(whole, new Rectangle(0, 0, area.Width, area.Height), area, GraphicsUnit.Pixel);
        return copy;
      }
    } finally { SelectObject(dc, old); DeleteObject(dib); DeleteDC(dc); }
  }
}
'@
[Leo]::Init()

$AE = [System.Windows.Automation.AutomationElement]
$known = @{}
$lastId = 0
$apps = @{}
$pats = [ordered]@{
  press  = [System.Windows.Automation.InvokePattern]
  toggle = [System.Windows.Automation.TogglePattern]
  select = [System.Windows.Automation.SelectionItemPattern]
  expand = [System.Windows.Automation.ExpandCollapsePattern]
  value  = [System.Windows.Automation.ValuePattern]
  scroll = [System.Windows.Automation.ScrollPattern]
}
$cache = New-Object System.Windows.Automation.CacheRequest
$cache.TreeScope = 'Element'
foreach ($p in 'Name','ControlType','IsEnabled','IsPassword','IsOffscreen','BoundingRectangle','HasKeyboardFocus','NativeWindowHandle') { $cache.Add($AE.GetField($p + 'Property').GetValue($null)) }
foreach ($p in $pats.Values) { $cache.Add($p.GetField('Pattern').GetValue($null)) }
$cache.Add([System.Windows.Automation.ValuePattern]::ValueProperty)
$cache.Add([System.Windows.Automation.ValuePattern]::IsReadOnlyProperty)
$cache.Add([System.Windows.Automation.TogglePattern]::ToggleStateProperty)
$cache.Add([System.Windows.Automation.SelectionItemPattern]::IsSelectedProperty)
$cache.Add([System.Windows.Automation.ExpandCollapsePattern]::ExpandCollapseStateProperty)

function Get-Cached($el, $kind) {
  $found = $null
  if ($el.TryGetCachedPattern($pats[$kind].GetField('Pattern').GetValue($null), [ref]$found)) { return $found }
}
function Get-Live($el, $kind) {
  $found = $null
  if ($el.TryGetCurrentPattern($pats[$kind].GetField('Pattern').GetValue($null), [ref]$found)) { return $found }
}
function Get-AppInfo([uint32]$processId) {
  if (-not $apps.ContainsKey($processId)) {
    $p = Get-Process -Id $processId -ErrorAction SilentlyContinue
    $path = ''; $about = ''
    if ($p) { try { $path = $p.MainModule.FileName; $about = $p.MainModule.FileVersionInfo.FileDescription } catch { $path = '' } }
    $apps[$processId] = @{ exe = [string]$(if ($p) { $p.ProcessName }); path = [string]$path; about = [string]$about; start = $(if ($p) { try { $p.StartTime.Ticks } catch { 0 } }) }
  }
  $apps[$processId]
}
function Get-Role($el) { $el.Cached.ControlType.ProgrammaticName -replace '^ControlType\.', '' }
function Get-Described($el) {
  $c = $el.Cached
  $secret = [Leo]::IsPasswordBox($c.NativeWindowHandle)
  # The name of a badly described box is its text, so a secret one gets none.
  $item = [ordered]@{ role = (Get-Role $el); name = $(if ($secret -and -not $c.IsPassword) { '' } else { [string]$c.Name }) }
  if (-not $c.IsEnabled) { $item.disabled = $true }
  if ($c.HasKeyboardFocus) { $item.focused = $true }
  $secret = $secret -or $c.IsPassword
  if ($secret) { $item.password = $true }
  $can = @($pats.Keys | Where-Object { $null -ne (Get-Cached $el $_) })
  if ($can -contains 'value') {
    if (-not $secret) { $v = [string]$el.GetCachedPropertyValue([System.Windows.Automation.ValuePattern]::ValueProperty); if ($v -and $v -ne $c.Name) { $item.value = $v } }
    if ($el.GetCachedPropertyValue([System.Windows.Automation.ValuePattern]::IsReadOnlyProperty)) { $can = @($can | Where-Object { $_ -ne 'value' }) }
  }
  if ($can -contains 'toggle') { $item.state = [string]$el.GetCachedPropertyValue([System.Windows.Automation.TogglePattern]::ToggleStateProperty) }
  if ($can -contains 'expand') { $item.state = [string]$el.GetCachedPropertyValue([System.Windows.Automation.ExpandCollapsePattern]::ExpandCollapseStateProperty) }
  if ($can -contains 'select' -and $el.GetCachedPropertyValue([System.Windows.Automation.SelectionItemPattern]::IsSelectedProperty)) { $item.selected = $true }
  if ($item.role -eq 'Document' -and -not $item.value -and -not $secret) {
    $t = $null
    if ($el.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$t)) { $item.value = [string]$t.DocumentRange.GetText(4000) }
  }
  $item.can = @($can)
  $item
}
function Read-Window([long]$handle, [int]$max) {
  $scope = $cache.Activate()
  $everything = New-Object System.Windows.Automation.PropertyCondition($AE::IsControlElementProperty, $true)
  try {
    # Open menus first: they are what the next click is about.
    $all = @(foreach ($h in @([Leo]::Popups($handle)) + $handle) {
      try { $AE::FromHandle([IntPtr]$h).FindAll('Descendants', $everything) } catch { if ($h -eq $handle) { throw } }
    })
  }
  finally { $scope.Dispose() }
  $known.Clear()
  $items = New-Object System.Collections.ArrayList
  $hidden = 0
  foreach ($el in $all) {
    $d = Get-Described $el
    if (-not $d.name -and -not $d.value -and $d.can.Count -eq 0 -and -not $d.password) { continue }
    if ($el.Cached.IsOffscreen) { $hidden++; continue }
    if ($items.Count -ge $max) { $hidden++; continue }
    # Ids are never used twice, so an old one cannot mean a different control later.
    $script:lastId++; $n = $script:lastId
    $known["$n"] = @{ el = $el; name = [string]$el.Cached.Name; role = $d.role; handle = $handle }
    $d.id = "$n"
    [void]$items.Add($d)
  }
  @{ items = $items.ToArray(); notShown = $hidden }
}
function Get-Element($id) {
  $k = $known[[string]$id]
  if (-not $k) { throw 'CHANGED' }
  try { $fresh = $k.el.GetUpdatedCache($cache) } catch { throw 'CHANGED' }
  if ([string]$fresh.Cached.Name -ne $k.name -or (Get-Role $fresh) -ne $k.role) { throw 'CHANGED' }
  $k.el = $fresh
  $fresh
}
function Get-Middle($el) {
  $r = $el.Cached.BoundingRectangle
  if ($r.IsEmpty) { throw 'That is not visible in the window.' }
  @([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
}
function Use-Screen([long]$handle) {
  $waited = 0
  while ([Leo]::UserIdle() -lt 1500) { if ($waited -ge 10000) { throw 'USER_ACTIVE' }; Start-Sleep -Milliseconds 250; $waited += 250 }
  if (-not [Leo]::Front($handle)) { throw 'That window could not be brought to the front.' }
}
function Assert-Over([long]$handle, [int]$x, [int]$y) { if (-not [Leo]::Over($handle, $x, $y)) { throw 'Something else is in front of that spot.' } }

$ops = @{
  windows = { param($q)
    @([Leo]::Windows() | ForEach-Object {
      $a = Get-AppInfo $_.Pid
      @{ handle = $_.Handle; pid = $_.Pid; title = $_.Title; minimized = $_.Minimized; exe = $a.exe; path = $a.path; about = $a.about }
    })
  }
  startMenu = { param($q) @(Get-StartApps | ForEach-Object { @{ name = $_.Name; id = $_.AppID } }) }
  # Through the Windows shell, so the app starts with the user's own settings and not LEO's.
  open = { param($q)
    $item = (New-Object -ComObject Shell.Application).Namespace('shell:AppsFolder').ParseName([string]$q.id)
    if (-not $item) { throw 'That app is not in the Start menu.' }
    $item.InvokeVerb('open')
  }
  read = { param($q) Read-Window $q.handle $q.max }
  describe = { param($q) Get-Described (Get-Element $q.id) }
  at = { param($q)
    $r = [Leo]::Bounds($q.handle)
    $x = $r.L + [int]$q.x; $y = $r.T + [int]$q.y
    Assert-Over $q.handle $x $y
    $scope = $cache.Activate()
    try { $el = $AE::FromPoint((New-Object System.Windows.Point($x, $y))) } finally { $scope.Dispose() }
    Get-Described $el
  }
  focused = { param($q)
    $scope = $cache.Activate()
    try { $el = $AE::FocusedElement } finally { $scope.Dispose() }
    if (-not [Leo]::IsFront($q.handle)) { return $null }
    Get-Described $el
  }
  click = { param($q)
    $el = Get-Element $q.id
    if (-not $el.Cached.IsEnabled) { throw 'That control is switched off right now.' }
    foreach ($kind in 'press', 'toggle', 'select', 'expand') {
      $p = Get-Live $el $kind
      if (-not $p) { continue }
      switch ($kind) {
        'press' { $p.Invoke() }
        'toggle' { $p.Toggle() }
        'select' { $p.Select() }
        'expand' { if ($p.Current.ExpandCollapseState -eq 'Expanded') { $p.Collapse() } else { $p.Expand() } }
      }
      return $kind
    }
    $at = Get-Middle $el
    Use-Screen $q.handle
    Assert-Over $q.handle $at[0] $at[1]
    [Leo]::Click($at[0], $at[1], 'left')
    'mouse'
  }
  setText = { param($q)
    $el = Get-Element $q.id
    if ($el.Cached.IsPassword -or [Leo]::IsPasswordBox($el.Cached.NativeWindowHandle)) { throw 'LEO does not fill in passwords.' }
    $p = Get-Live $el 'value'
    if ($p -and -not $p.Current.IsReadOnly) { $p.SetValue([string]$q.text); return 'set' }
    throw 'NO_VALUE'
  }
  front = { param($q) Use-Screen $q.handle }
  focus = { param($q) Use-Screen $q.handle; (Get-Element $q.id).SetFocus() }
  typeText = { param($q) Use-Screen $q.handle; [Leo]::TypeText([string]$q.text) }
  keys = { param($q)
    Use-Screen $q.handle
    $codes = @($q.codes)
    try { foreach ($c in $codes) { [Leo]::KeyEvent([uint16]$c, $false) } }
    finally { [array]::Reverse($codes); foreach ($c in $codes) { [Leo]::KeyEvent([uint16]$c, $true) } }
  }
  scroll = { param($q)
    $p = Get-Live (Get-Element $q.id) 'scroll'
    if (-not $p) { throw 'That cannot be scrolled.' }
    $p.Scroll('NoAmount', $(if ($q.up) { 'LargeDecrement' } else { 'LargeIncrement' }))
  }
  picture = { param($q)
    $b = [Leo]::Picture($q.handle)
    try {
      $scale = [Math]::Min(1.0, [double]$q.size / [Math]::Max($b.Width, $b.Height))
      $w = [int]($b.Width * $scale); $h = [int]($b.Height * $scale)
      $small = New-Object System.Drawing.Bitmap([int]$q.size, [int]$q.size)
      $g = [System.Drawing.Graphics]::FromImage($small)
      $g.InterpolationMode = 'HighQualityBicubic'
      $g.DrawImage($b, 0, 0, $w, $h)
      $g.Dispose()
      $ms = New-Object System.IO.MemoryStream
      $jpeg = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
      $opt = New-Object System.Drawing.Imaging.EncoderParameters(1)
      $opt.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]80)
      $small.Save($ms, $jpeg, $opt)
      @{ data = [Convert]::ToBase64String($ms.ToArray()); width = $w; height = $h; scale = $scale }
    } finally { $b.Dispose() }
  }
  mouse = { param($q)
    Use-Screen $q.handle
    $r = [Leo]::Bounds($q.handle)
    $x = $r.L + [int]$q.x; $y = $r.T + [int]$q.y
    Assert-Over $q.handle $x $y
    switch ($q.kind) {
      'drag' { $x2 = $r.L + [int]$q.x2; $y2 = $r.T + [int]$q.y2; Assert-Over $q.handle $x2 $y2; [Leo]::Drag($x, $y, $x2, $y2) }
      'wheel' { [Leo]::Wheel($x, $y, [int]$q.notches) }
      default { [Leo]::Click($x, $y, [string]$q.kind) }
    }
  }
}

$out.WriteLine('{"ready":true}')
while ($null -ne ($line = $in.ReadLine())) {
  $q = $null
  try {
    $q = $line | ConvertFrom-Json
    $result = & $ops[[string]$q.op] $q
    $reply = @{ call = $q.call; ok = $true; result = $result }
  } catch {
    $e = $_.Exception
    while ($e.InnerException) { $e = $e.InnerException }
    $text = if ($e -is [System.Windows.Automation.ElementNotAvailableException]) { 'CHANGED' } else { $e.Message }
    $reply = @{ call = $q.call; ok = $false; error = $text }
  }
  $out.WriteLine((ConvertTo-Json $reply -Depth 6 -Compress))
}
`;

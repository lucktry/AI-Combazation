import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import path from 'node:path';

export interface NativeFolderPickRequest {
  initialDir?: string;
  purpose?: 'select' | 'bind' | string;
}

export type NativeFolderPickResponse =
  | { status: 'selected'; path: string }
  | { status: 'cancelled' }
  | { status: 'busy'; code: 'picker_busy'; error: string }
  | { status: 'unavailable'; fallback: 'builtin'; code: string; reason: string };

export interface NativeFilePickRequest {
  initialDir?: string;
  purpose?: 'context' | 'review' | string;
  multiple?: boolean;
}

export type NativeFilePickResponse =
  | { status: 'selected'; paths: string[] }
  | { status: 'cancelled' }
  | { status: 'busy'; code: 'picker_busy'; error: string }
  | { status: 'unavailable'; fallback: 'manual'; code: string; reason: string };

export interface LocalGuardResult {
  allowed: boolean;
  statusCode: number;
  code?: string;
  error?: string;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function isLoopbackIp(raw?: string): boolean {
  if (!raw) return false;
  const ip = raw.trim().toLowerCase();
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function extractHostName(hostHeader: string): string {
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']');
    return end > 0 ? trimmed.slice(0, end + 1) : '';
  }
  return trimmed.split(':')[0] || '';
}

export function verifyLocalInteractiveRequest(req: IncomingMessage): LocalGuardResult {
  if (!isLoopbackIp(req.socket?.remoteAddress)) {
    return {
      allowed: false,
      statusCode: 403,
      code: 'remote_forbidden',
      error: '原生目录选择器仅允许本机回环访问',
    };
  }

  if (req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.headers.forwarded) {
    return {
      allowed: false,
      statusCode: 403,
      code: 'proxy_forbidden',
      error: '禁止通过代理或远端转发触发本机目录选择窗口',
    };
  }

  const hostHeader = String(req.headers.host || '').trim();
  const hostName = extractHostName(hostHeader);
  if (!hostHeader || !LOOPBACK_HOSTS.has(hostName)) {
    return {
      allowed: false,
      statusCode: 403,
      code: 'invalid_host',
      error: '禁止非本机域名触发目录选择窗口',
    };
  }

  const fetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return {
      allowed: false,
      statusCode: 403,
      code: 'cross_site_forbidden',
      error: '禁止跨站请求触发本机目录选择窗口',
    };
  }

  const originHeader = String(req.headers.origin || '').trim();
  if (originHeader) {
    try {
      const originUrl = new URL(originHeader);
      if (
        (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') ||
        originUrl.host.toLowerCase() !== hostHeader.toLowerCase()
      ) {
        return {
          allowed: false,
          statusCode: 403,
          code: 'cross_site_forbidden',
          error: '请求来源与当前本机服务不一致，已拒绝触发原生目录窗口',
        };
      }
    } catch {
      return {
        allowed: false,
        statusCode: 403,
        code: 'cross_site_forbidden',
        error: '无效的请求来源，已拒绝触发原生目录窗口',
      };
    }
  } else {
    const refererHeader = String(req.headers.referer || '').trim();
    if (refererHeader) {
      try {
        const refUrl = new URL(refererHeader);
        if (refUrl.host.toLowerCase() !== hostHeader.toLowerCase()) {
          return {
            allowed: false,
            statusCode: 403,
            code: 'cross_site_forbidden',
            error: '请求引用来源与本机服务不一致，已拒绝触发原生目录窗口',
          };
        }
      } catch {
        return {
          allowed: false,
          statusCode: 403,
          code: 'cross_site_forbidden',
          error: '无效的引用来源，已拒绝触发原生目录窗口',
        };
      }
    }
  }

  return { allowed: true, statusCode: 200 };
}

export function resolveValidInitialDirectory(rawInput?: string): string {
  const trimmed = String(rawInput || '').trim();
  if (trimmed) {
    try {
      let cur = path.resolve(trimmed);
      for (let i = 0; i < 8; i++) {
        if (fs.existsSync(cur)) {
          try {
            if (fs.statSync(cur).isDirectory()) return cur;
          } catch {
            // Try parent directory
          }
        }
        const parent = path.dirname(cur);
        if (!parent || parent === cur) break;
        cur = parent;
      }
    } catch {
      // Ignore invalid path syntax and fall back cleanly
    }
  }
  const home = os.homedir();
  try {
    if (home && fs.existsSync(home) && fs.statSync(home).isDirectory()) {
      return home;
    }
  } catch {
    // Ignore
  }
  return '';
}

const WIN_MODERN_FOLDER_PICKER_PS = [
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
  'function Write-PickResult($obj) {',
  '  $json = ($obj | ConvertTo-Json -Compress)',
  '  [Console]::Out.WriteLine("COMB_PICKER_JSON:" + $json)',
  '}',
  'if (-not [Environment]::UserInteractive) {',
  "  Write-PickResult @{ status = 'unavailable'; code = 'no_desktop'; reason = '当前为无桌面交互会话，已切换到内置目录浏览' }",
  '  exit 0',
  '}',
  'Add-Type -AssemblyName System.Windows.Forms',
  'Add-Type -AssemblyName System.Drawing',
  '$cs = @"',
  'using System;',
  'using System.Runtime.InteropServices;',
  'using System.Windows.Forms;',
  'public static class CombWinFolderPicker {',
  '  private const uint PICK_FLAGS = 0x00000020u | 0x00000040u | 0x00000800u | 0x00000008u;',
  '  private const uint SIGDN_FS_PATH = 0x80058000u;',
  '  private const uint HR_CANCELLED = 0x800704C7u;',
  '  private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);',
  '  private const uint SWP_NOMOVE = 0x0002u;',
  '  private const uint SWP_NOSIZE = 0x0001u;',
  '  private const uint SWP_SHOWWINDOW = 0x0040u;',
  '  private delegate bool EnumThreadProc(IntPtr hWnd, IntPtr lParam);',
  '  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]',
  '  private static extern int SHCreateItemFromParsingName(string pszPath, IntPtr pbc, ref Guid riid, out IFolderShellItem ppv);',
  '  [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();',
  '  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, IntPtr lpdwProcessId);',
  '  [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);',
  '  [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);',
  '  [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hWnd);',
  '  [DllImport("user32.dll")] private static extern bool AllowSetForegroundWindow(int dwProcessId);',
  '  [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);',
  '  [DllImport("user32.dll")] private static extern bool EnumThreadWindows(uint dwThreadId, EnumThreadProc lpfn, IntPtr lParam);',
  '  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);',
  '  [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();',
  '  private static void ForceTopMost(IntPtr hWnd) {',
  '    if (hWnd == IntPtr.Zero) return;',
  '    try {',
  '      AllowSetForegroundWindow(-1);',
  '      IntPtr fg = GetForegroundWindow();',
  '      uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, IntPtr.Zero) : 0;',
  '      uint me = GetCurrentThreadId();',
  '      bool attached = fgThread != 0 && fgThread != me && AttachThreadInput(me, fgThread, true);',
  '      try {',
  '        SetWindowPos(hWnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);',
  '        BringWindowToTop(hWnd);',
  '        SetForegroundWindow(hWnd);',
  '      } finally {',
  '        if (attached) AttachThreadInput(me, fgThread, false);',
  '      }',
  '    } catch {}',
  '  }',
  '  [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
  '  private interface IFolderShellItem {',
  '    void _s3();',
  '    void _s4();',
  '    [PreserveSig] int GetDisplayName(uint sigdn, out IntPtr ppszName);',
  '  }',
  '  [ComImport, Guid("d57c7288-d4ad-4768-be02-9d969532d960"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
  '  private interface IModernOpenDialog {',
  '    [PreserveSig] int Show(IntPtr owner);',
  '    void _s4();',
  '    void _s5();',
  '    void _s6();',
  '    void _s7();',
  '    void _s8();',
  '    [PreserveSig] int SetOptions(uint fos);',
  '    [PreserveSig] int GetOptions(out uint fos);',
  '    void _s11();',
  '    [PreserveSig] int SetFolder(IFolderShellItem psi);',
  '    void _s13();',
  '    void _s14();',
  '    void _s15();',
  '    void _s16();',
  '    [PreserveSig] int SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);',
  '    [PreserveSig] int SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string text);',
  '    void _s19();',
  '    [PreserveSig] int GetResult(out IFolderShellItem item);',
  '  }',
  '  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]',
  '  private class ModernOpenDialogClass {}',
  '  public static string[] Pick(string initialDir, string title, string okLabel) {',
  '    Form owner = null;',
  '    IModernOpenDialog dlg = (IModernOpenDialog)(new ModernOpenDialogClass());',
  '    try {',
  '      uint opts = 0;',
  '      dlg.GetOptions(out opts);',
  '      dlg.SetOptions(opts | PICK_FLAGS);',
  '      if (!string.IsNullOrEmpty(title)) dlg.SetTitle(title);',
  '      if (!string.IsNullOrEmpty(okLabel)) dlg.SetOkButtonLabel(okLabel);',
  '      if (!string.IsNullOrEmpty(initialDir)) {',
  '        Guid itemGuid = typeof(IFolderShellItem).GUID;',
  '        IFolderShellItem startItem;',
  '        if (SHCreateItemFromParsingName(initialDir, IntPtr.Zero, ref itemGuid, out startItem) == 0 && startItem != null) {',
  '          dlg.SetFolder(startItem);',
  '          Marshal.ReleaseComObject(startItem);',
  '        }',
  '      }',
  '      owner = new Form();',
  '      owner.FormBorderStyle = FormBorderStyle.None;',
  '      owner.ShowInTaskbar = false;',
  '      owner.TopMost = true;',
  '      owner.Opacity = 0;',
  '      owner.StartPosition = FormStartPosition.Manual;',
  '      owner.Size = new System.Drawing.Size(1, 1);',
  '      System.Drawing.Rectangle wa = Screen.PrimaryScreen.WorkingArea;',
  '      owner.Location = new System.Drawing.Point(wa.Left + wa.Width / 2, wa.Top + wa.Height / 2);',
  '      owner.Show();',
  '      ForceTopMost(owner.Handle);',
  '      owner.Activate();',
  '      Timer topTimer = new Timer();',
  '      int ticks = 0;',
  '      IntPtr ownerHandle = owner.Handle;',
  '      uint tid = GetCurrentThreadId();',
  '      topTimer.Interval = 60;',
  '      topTimer.Tick += delegate {',
  '        ticks++;',
  '        EnumThreadWindows(tid, delegate(IntPtr h, IntPtr l) {',
  '          if (h != ownerHandle && IsWindowVisible(h)) {',
  '            ForceTopMost(h);',
  '          }',
  '          return true;',
  '        }, IntPtr.Zero);',
  '        if (ticks >= 12) { topTimer.Stop(); }',
  '      };',
  '      topTimer.Start();',
  '      int hr;',
  '      try {',
  '        hr = dlg.Show(ownerHandle);',
  '      } finally {',
  '        topTimer.Stop();',
  '        topTimer.Dispose();',
  '      }',
  '      if ((uint)hr == HR_CANCELLED) return new string[] { "cancelled", "" };',
  '      if (hr != 0) return new string[] { "unavailable", "hr_" + ((uint)hr).ToString("X8") };',
  '      IFolderShellItem resultItem;',
  '      if (dlg.GetResult(out resultItem) != 0 || resultItem == null) return new string[] { "cancelled", "" };',
  '      try {',
  '        IntPtr ptr = IntPtr.Zero;',
  '        if (resultItem.GetDisplayName(SIGDN_FS_PATH, out ptr) != 0 || ptr == IntPtr.Zero) {',
  '          return new string[] { "unavailable", "no_fs_path" };',
  '        }',
  '        try {',
  '          string selected = Marshal.PtrToStringUni(ptr) ?? "";',
  '          return new string[] { "selected", selected };',
  '        } finally {',
  '          Marshal.FreeCoTaskMem(ptr);',
  '        }',
  '      } finally {',
  '        Marshal.ReleaseComObject(resultItem);',
  '      }',
  '    } finally {',
  '      if (owner != null) {',
  '        try { owner.Close(); owner.Dispose(); } catch {}',
  '      }',
  '      Marshal.ReleaseComObject(dlg);',
  '    }',
  '  }',
  '}',
  '"@',
  'Add-Type -TypeDefinition $cs -Language CSharp -ReferencedAssemblies System.Windows.Forms,System.Drawing',
  'if ([System.Environment]::GetEnvironmentVariable("COMB_PICKER_DRYRUN") -eq "1") {',
  '  Write-PickResult @{ status = "unavailable"; code = "dry_run"; reason = "compiled" }',
  '  exit 0',
  '}',
  '$initDir = [System.Environment]::GetEnvironmentVariable("COMB_PICKER_INITIAL_DIR")',
  '$title = [System.Environment]::GetEnvironmentVariable("COMB_PICKER_TITLE")',
  '$okLbl = [System.Environment]::GetEnvironmentVariable("COMB_PICKER_OK_LABEL")',
  '$res = [CombWinFolderPicker]::Pick($initDir, $title, $okLbl)',
  'if ($res[0] -eq "selected" -and $res[1]) {',
  '  Write-PickResult @{ status = "selected"; path = $res[1] }',
  '} elseif ($res[0] -eq "cancelled") {',
  '  Write-PickResult @{ status = "cancelled" }',
  '} else {',
  '  Write-PickResult @{ status = "unavailable"; code = $res[1]; reason = "Windows 原生目录窗口当前不可用，已切换到内置目录浏览" }',
  '}',
].join('\r\n');

export function getWindowsPickerEncodedCommand(): string {
  return Buffer.from(WIN_MODERN_FOLDER_PICKER_PS, 'utf16le').toString('base64');
}

const WIN_MODERN_FILE_PICKER_PS = [
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
  'function Write-PickResult($obj) {',
  '  $json = ($obj | ConvertTo-Json -Compress)',
  '  [Console]::Out.WriteLine("COMB_PICKER_JSON:" + $json)',
  '}',
  'if (-not [Environment]::UserInteractive) {',
  "  Write-PickResult @{ status = 'unavailable'; code = 'no_desktop'; reason = '当前为无桌面交互会话，请手动输入文件路径' }",
  '  exit 0',
  '}',
  'Add-Type -AssemblyName System.Windows.Forms',
  'Add-Type -AssemblyName System.Drawing',
  '$cs = @"',
  'using System;',
  'using System.Runtime.InteropServices;',
  'using System.Windows.Forms;',
  'public static class CombWinFilePicker {',
  '  private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);',
  '  private const uint SWP_NOMOVE = 0x0002u;',
  '  private const uint SWP_NOSIZE = 0x0001u;',
  '  private const uint SWP_SHOWWINDOW = 0x0040u;',
  '  private delegate bool EnumThreadProc(IntPtr hWnd, IntPtr lParam);',
  '  [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();',
  '  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, IntPtr lpdwProcessId);',
  '  [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);',
  '  [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);',
  '  [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hWnd);',
  '  [DllImport("user32.dll")] private static extern bool AllowSetForegroundWindow(int dwProcessId);',
  '  [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);',
  '  [DllImport("user32.dll")] private static extern bool EnumThreadWindows(uint dwThreadId, EnumThreadProc lpfn, IntPtr lParam);',
  '  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);',
  '  [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();',
  '  private static void ForceTopMost(IntPtr hWnd) {',
  '    if (hWnd == IntPtr.Zero) return;',
  '    try {',
  '      AllowSetForegroundWindow(-1);',
  '      IntPtr fg = GetForegroundWindow();',
  '      uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, IntPtr.Zero) : 0;',
  '      uint me = GetCurrentThreadId();',
  '      bool attached = fgThread != 0 && fgThread != me && AttachThreadInput(me, fgThread, true);',
  '      try {',
  '        SetWindowPos(hWnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);',
  '        BringWindowToTop(hWnd);',
  '        SetForegroundWindow(hWnd);',
  '      } finally {',
  '        if (attached) AttachThreadInput(me, fgThread, false);',
  '      }',
  '    } catch {}',
  '  }',
  '  public static string[] Pick(string initialDir, string title, bool multi) {',
  '    Application.EnableVisualStyles();',
  '    Form owner = null;',
  '    OpenFileDialog dlg = new OpenFileDialog();',
  '    Timer topTimer = null;',
  '    try {',
  '      dlg.AutoUpgradeEnabled = true;',
  '      dlg.CheckFileExists = true;',
  '      dlg.DereferenceLinks = true;',
  '      dlg.RestoreDirectory = false;',
  '      dlg.Multiselect = multi;',
  '      dlg.Filter = "所有文件 (*.*)|*.*|文档与代码 (*.md;*.txt;*.pdf;*.doc;*.docx;*.xls;*.xlsx;*.ppt;*.pptx;*.json;*.yaml;*.yml;*.ts;*.tsx;*.js;*.jsx;*.py;*.html;*.css)|*.md;*.txt;*.pdf;*.doc;*.docx;*.xls;*.xlsx;*.ppt;*.pptx;*.json;*.yaml;*.yml;*.ts;*.tsx;*.js;*.jsx;*.py;*.html;*.css";',
  '      if (!string.IsNullOrEmpty(title)) dlg.Title = title;',
  '      if (!string.IsNullOrEmpty(initialDir)) dlg.InitialDirectory = initialDir;',
  '      owner = new Form();',
  '      owner.FormBorderStyle = FormBorderStyle.None;',
  '      owner.ShowInTaskbar = false;',
  '      owner.TopMost = true;',
  '      owner.Opacity = 0;',
  '      owner.StartPosition = FormStartPosition.Manual;',
  '      owner.Size = new System.Drawing.Size(1, 1);',
  '      System.Drawing.Rectangle wa = Screen.PrimaryScreen.WorkingArea;',
  '      owner.Location = new System.Drawing.Point(wa.Left + wa.Width / 2, wa.Top + wa.Height / 2);',
  '      owner.Show();',
  '      ForceTopMost(owner.Handle);',
  '      owner.Activate();',
  '      topTimer = new Timer();',
  '      int ticks = 0;',
  '      IntPtr ownerHandle = owner.Handle;',
  '      uint tid = GetCurrentThreadId();',
  '      topTimer.Interval = 60;',
  '      topTimer.Tick += delegate {',
  '        ticks++;',
  '        EnumThreadWindows(tid, delegate(IntPtr h, IntPtr l) {',
  '          if (h != ownerHandle && IsWindowVisible(h)) {',
  '            ForceTopMost(h);',
  '          }',
  '          return true;',
  '        }, IntPtr.Zero);',
  '        if (ticks >= 12) { topTimer.Stop(); }',
  '      };',
  '      topTimer.Start();',
  '      DialogResult dr = dlg.ShowDialog(owner);',
  '      if (dr == DialogResult.OK && dlg.FileNames != null && dlg.FileNames.Length > 0) {',
  '        return dlg.FileNames;',
  '      }',
  '      return new string[0];',
  '    } finally {',
  '      if (topTimer != null) { try { topTimer.Stop(); topTimer.Dispose(); } catch {} }',
  '      if (owner != null) { try { owner.Close(); owner.Dispose(); } catch {} }',
  '      dlg.Dispose();',
  '    }',
  '  }',
  '}',
  '"@',
  'Add-Type -TypeDefinition $cs -Language CSharp -ReferencedAssemblies System.Windows.Forms,System.Drawing',
  'if ([System.Environment]::GetEnvironmentVariable("COMB_PICKER_DRYRUN") -eq "1") {',
  '  Write-PickResult @{ status = "unavailable"; code = "dry_run"; reason = "compiled" }',
  '  exit 0',
  '}',
  '$initDir = [System.Environment]::GetEnvironmentVariable("COMB_PICKER_INITIAL_DIR")',
  '$title = [System.Environment]::GetEnvironmentVariable("COMB_PICKER_TITLE")',
  '$multi = ([System.Environment]::GetEnvironmentVariable("COMB_PICKER_MULTI") -ne "0")',
  '$res = [CombWinFilePicker]::Pick($initDir, $title, $multi)',
  'if ($res -and $res.Length -gt 0) {',
  '  Write-PickResult @{ status = "selected"; paths = @($res) }',
  '} else {',
  '  Write-PickResult @{ status = "cancelled" }',
  '}',
].join('\r\n');

export function getWindowsFilePickerEncodedCommand(): string {
  return Buffer.from(WIN_MODERN_FILE_PICKER_PS, 'utf16le').toString('base64');
}

interface MockPickerConfig {
  action?: 'select' | 'cancel' | 'unavailable' | 'error';
  path?: string;
  delayMs?: number;
  reason?: string;
  code?: string;
}

async function runMockFolderPickerIfConfigured(
  initialDir: string,
  purpose: string
): Promise<NativeFolderPickResponse | null> {
  const mockSpec = process.env.AI_COMBAZATION_MOCK_FOLDER_PICKER?.trim();
  if (!mockSpec) return null;

  let cfg: MockPickerConfig = {};
  try {
    const raw = mockSpec.startsWith('{') ? mockSpec : fs.readFileSync(mockSpec, 'utf8');
    cfg = JSON.parse(raw) as MockPickerConfig;
  } catch {
    return {
      status: 'unavailable',
      fallback: 'builtin',
      code: 'mock_config_error',
      reason: '模拟原生目录配置读取失败，已回退内置目录浏览',
    };
  }

  const logPath = process.env.AI_COMBAZATION_MOCK_FOLDER_PICKER_LOG?.trim();
  if (logPath) {
    try {
      fs.appendFileSync(
        logPath,
        `${JSON.stringify({ ts: Date.now(), initialDir, purpose, action: cfg.action || 'cancel' })}\n`,
        'utf8'
      );
    } catch {
      // Ignore test log write errors
    }
  }

  const delayMs = Number(cfg.delayMs) || 0;
  if (delayMs > 0) {
    await new Promise((r) => setTimeout(r, Math.min(delayMs, 5000)));
  }

  if (cfg.action === 'select' && typeof cfg.path === 'string' && cfg.path.trim()) {
    const resolved = path.resolve(cfg.path.trim());
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      return {
        status: 'unavailable',
        fallback: 'builtin',
        code: 'invalid_selected_dir',
        reason: '所选路径不是有效本机目录，已切换到内置目录浏览',
      };
    }
    return { status: 'selected', path: resolved };
  }
  if (cfg.action === 'cancel') {
    return { status: 'cancelled' };
  }
  return {
    status: 'unavailable',
    fallback: 'builtin',
    code: cfg.code || (cfg.action === 'error' ? 'native_error' : 'native_unavailable'),
    reason: cfg.reason || '本机原生目录窗口暂不可用，已切换到内置目录浏览',
  };
}

interface MockFilePickerConfig {
  action?: 'select' | 'cancel' | 'unavailable' | 'error';
  paths?: string[];
  delayMs?: number;
  reason?: string;
  code?: string;
}

async function runMockFilePickerIfConfigured(
  initialDir: string,
  purpose: string,
  multiple: boolean
): Promise<NativeFilePickResponse | null> {
  const mockSpec = process.env.AI_COMBAZATION_MOCK_FILE_PICKER?.trim();
  if (!mockSpec) return null;

  let cfg: MockFilePickerConfig = {};
  try {
    const raw = mockSpec.startsWith('{') ? mockSpec : fs.readFileSync(mockSpec, 'utf8');
    cfg = JSON.parse(raw) as MockFilePickerConfig;
  } catch {
    return {
      status: 'unavailable',
      fallback: 'manual',
      code: 'mock_config_error',
      reason: '模拟原生文件选择配置读取失败，请手动输入路径',
    };
  }

  const logPath = process.env.AI_COMBAZATION_MOCK_FILE_PICKER_LOG?.trim();
  if (logPath) {
    try {
      fs.appendFileSync(
        logPath,
        `${JSON.stringify({ ts: Date.now(), initialDir, purpose, multiple, action: cfg.action || 'cancel' })}\n`,
        'utf8'
      );
    } catch {
      // Ignore test log write errors
    }
  }

  const delayMs = Number(cfg.delayMs) || 0;
  if (delayMs > 0) {
    await new Promise((r) => setTimeout(r, Math.min(delayMs, 5000)));
  }

  if (cfg.action === 'select' && Array.isArray(cfg.paths) && cfg.paths.length > 0) {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const rawPath of cfg.paths) {
      if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
      const resolved = path.resolve(rawPath.trim());
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
        if (!seen.has(key)) {
          seen.add(key);
          out.push(resolved);
        }
      }
    }
    if (out.length === 0) {
      return {
        status: 'unavailable',
        fallback: 'manual',
        code: 'invalid_selected_file',
        reason: '所选路径不是有效文件，请手动输入路径',
      };
    }
    return { status: 'selected', paths: multiple ? out : [out[0]] };
  }
  if (cfg.action === 'cancel') {
    return { status: 'cancelled' };
  }
  return {
    status: 'unavailable',
    fallback: 'manual',
    code: cfg.code || (cfg.action === 'error' ? 'native_error' : 'native_unavailable'),
    reason: cfg.reason || '本机原生文件选择窗口暂不可用，请手动输入路径',
  };
}

export interface NativeFolderPickerController {
  isBusy: () => boolean;
  pickFolder: (req: NativeFolderPickRequest) => Promise<NativeFolderPickResponse>;
  pickFiles: (req: NativeFilePickRequest) => Promise<NativeFilePickResponse>;
  dispose: () => void;
}

export function createNativeFolderPicker(): NativeFolderPickerController {
  let active = false;
  let activeChild: ChildProcess | null = null;

  const dispose = () => {
    if (activeChild && activeChild.exitCode === null) {
      try {
        activeChild.kill();
      } catch {
        // Ignore
      }
    }
    activeChild = null;
    active = false;
  };

  const pickFolder = async (req: NativeFolderPickRequest): Promise<NativeFolderPickResponse> => {
    if (active) {
      return {
        status: 'busy',
        code: 'picker_busy',
        error: '目录选择窗口已打开，请先完成或关闭当前窗口',
      };
    }

    active = true;
    try {
      const initialDir = resolveValidInitialDirectory(req.initialDir);
      const purpose = req.purpose === 'bind' ? 'bind' : 'select';

      const mockResult = await runMockFolderPickerIfConfigured(initialDir, purpose);
      if (mockResult) {
        return mockResult;
      }

      if (process.platform !== 'win32') {
        return {
          status: 'unavailable',
          fallback: 'builtin',
          code: 'unsupported_platform',
          reason: '当前系统不支持 Windows 原生目录选择器，已切换到内置目录浏览',
        };
      }

      const systemRoot = process.env.SystemRoot || 'C:\\Windows';
      const psExe = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const commandExe = fs.existsSync(psExe) ? psExe : 'powershell.exe';
      const encoded = getWindowsPickerEncodedCommand();

      return await new Promise<NativeFolderPickResponse>((resolve) => {
        const child = spawn(
          commandExe,
          ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
          {
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: {
              ...process.env,
              COMB_PICKER_INITIAL_DIR: initialDir,
              COMB_PICKER_TITLE: purpose === 'bind' ? '选择已有项目目录' : '选择工作目录',
              COMB_PICKER_OK_LABEL: '选择此目录',
            },
          }
        );
        activeChild = child;

        let stdout = '';
        let settled = false;
        const finish = (out: NativeFolderPickResponse) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeoutId);
          if (activeChild === child) activeChild = null;
          resolve(out);
        };

        const timeoutId = setTimeout(() => {
          try {
            child.kill();
          } catch {
            // Ignore
          }
          finish({
            status: 'unavailable',
            fallback: 'builtin',
            code: 'picker_timeout',
            reason: '原生目录窗口等待超时，已切换到内置目录浏览',
          });
        }, 5 * 60 * 1000);

        child.stdout.on('data', (chunk: Buffer) => {
          stdout += chunk.toString('utf8');
        });
        child.stderr.on('data', () => {
          // Intentionally do not echo raw stderr to client to avoid leaking host details
        });
        child.once('error', () => {
          finish({
            status: 'unavailable',
            fallback: 'builtin',
            code: 'spawn_failed',
            reason: '无法启动 Windows 原生目录选择器，已切换到内置目录浏览',
          });
        });
        child.once('close', (code) => {
          if (code !== 0) {
            finish({
              status: 'unavailable',
              fallback: 'builtin',
              code: 'native_failed',
              reason: 'Windows 原生目录窗口当前不可用，已切换到内置目录浏览',
            });
            return;
          }
          const lines = stdout
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          const prefixed = [...lines].reverse().find((l) => l.startsWith('COMB_PICKER_JSON:'));
          const lastLine = prefixed
            ? prefixed.slice('COMB_PICKER_JSON:'.length)
            : lines[lines.length - 1] || '';
          try {
            const parsed = JSON.parse(lastLine) as {
              status?: string;
              path?: string;
              code?: string;
              reason?: string;
            };
            if (parsed.status === 'selected' && typeof parsed.path === 'string' && parsed.path.trim()) {
              const resolved = path.resolve(parsed.path.trim());
              if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
                finish({ status: 'selected', path: resolved });
                return;
              }
              finish({
                status: 'unavailable',
                fallback: 'builtin',
                code: 'invalid_selected_dir',
                reason: '所选路径不是有效文件夹，已切换到内置目录浏览',
              });
              return;
            }
            if (parsed.status === 'cancelled') {
              finish({ status: 'cancelled' });
              return;
            }
            finish({
              status: 'unavailable',
              fallback: 'builtin',
              code: parsed.code || 'native_unavailable',
              reason: parsed.reason || 'Windows 原生目录窗口不可用，已切换到内置目录浏览',
            });
          } catch {
            finish({
              status: 'unavailable',
              fallback: 'builtin',
              code: 'invalid_output',
              reason: '原生目录窗口返回格式异常，已切换到内置目录浏览',
            });
          }
        });
      });
    } finally {
      active = false;
      activeChild = null;
    }
  };

  const pickFiles = async (req: NativeFilePickRequest): Promise<NativeFilePickResponse> => {
    if (active) {
      return {
        status: 'busy',
        code: 'picker_busy',
        error: '文件或目录选择窗口已打开，请先完成或关闭当前窗口',
      };
    }

    active = true;
    try {
      const initialDir = resolveValidInitialDirectory(req.initialDir);
      const purpose = req.purpose === 'review' ? 'review' : 'context';
      const multiple = req.multiple !== false;

      const mockResult = await runMockFilePickerIfConfigured(initialDir, purpose, multiple);
      if (mockResult) {
        return mockResult;
      }

      if (process.platform !== 'win32') {
        return {
          status: 'unavailable',
          fallback: 'manual',
          code: 'unsupported_platform',
          reason: '当前系统不支持 Windows 原生文件选择器，请手动输入文件路径',
        };
      }

      const systemRoot = process.env.SystemRoot || 'C:\\Windows';
      const psExe = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const commandExe = fs.existsSync(psExe) ? psExe : 'powershell.exe';
      const encoded = getWindowsFilePickerEncodedCommand();

      return await new Promise<NativeFilePickResponse>((resolve) => {
        const child = spawn(
          commandExe,
          ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
          {
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: {
              ...process.env,
              COMB_PICKER_INITIAL_DIR: initialDir,
              COMB_PICKER_TITLE: purpose === 'review' ? '选择要审查的文件' : '选择要添加的文档或文件',
              COMB_PICKER_MULTI: multiple ? '1' : '0',
            },
          }
        );
        activeChild = child;

        let stdout = '';
        let settled = false;
        const finish = (out: NativeFilePickResponse) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeoutId);
          if (activeChild === child) activeChild = null;
          resolve(out);
        };

        const timeoutId = setTimeout(() => {
          try {
            child.kill();
          } catch {
            // Ignore
          }
          finish({
            status: 'unavailable',
            fallback: 'manual',
            code: 'picker_timeout',
            reason: '原生文件窗口等待超时，请手动输入文件路径',
          });
        }, 5 * 60 * 1000);

        child.stdout.on('data', (chunk: Buffer) => {
          stdout += chunk.toString('utf8');
        });
        child.stderr.on('data', () => {
          // Do not leak raw stderr
        });
        child.once('error', () => {
          finish({
            status: 'unavailable',
            fallback: 'manual',
            code: 'spawn_failed',
            reason: '无法启动 Windows 原生文件选择器，请手动输入文件路径',
          });
        });
        child.once('close', (code) => {
          if (code !== 0) {
            finish({
              status: 'unavailable',
              fallback: 'manual',
              code: 'native_failed',
              reason: 'Windows 原生文件窗口当前不可用，请手动输入文件路径',
            });
            return;
          }
          const lines = stdout
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          const prefixed = [...lines].reverse().find((l) => l.startsWith('COMB_PICKER_JSON:'));
          const lastLine = prefixed
            ? prefixed.slice('COMB_PICKER_JSON:'.length)
            : lines[lines.length - 1] || '';
          try {
            const parsed = JSON.parse(lastLine) as {
              status?: string;
              paths?: unknown;
              code?: string;
              reason?: string;
            };
            if (parsed.status === 'selected' && Array.isArray(parsed.paths)) {
              const out: string[] = [];
              const seen = new Set<string>();
              for (const rawPath of parsed.paths) {
                if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
                const resolved = path.resolve(rawPath.trim());
                if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
                  const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
                  if (!seen.has(key)) {
                    seen.add(key);
                    out.push(resolved);
                  }
                }
              }
              if (out.length > 0) {
                finish({ status: 'selected', paths: out });
                return;
              }
              finish({
                status: 'unavailable',
                fallback: 'manual',
                code: 'invalid_selected_file',
                reason: '所选路径不是有效文件，请手动输入文件路径',
              });
              return;
            }
            if (parsed.status === 'cancelled') {
              finish({ status: 'cancelled' });
              return;
            }
            finish({
              status: 'unavailable',
              fallback: 'manual',
              code: parsed.code || 'native_unavailable',
              reason: parsed.reason || 'Windows 原生文件窗口不可用，请手动输入文件路径',
            });
          } catch {
            finish({
              status: 'unavailable',
              fallback: 'manual',
              code: 'invalid_output',
              reason: '原生文件窗口返回格式异常，请手动输入文件路径',
            });
          }
        });
      });
    } finally {
      active = false;
      activeChild = null;
    }
  };

  return {
    isBusy: () => active,
    pickFolder,
    pickFiles,
    dispose,
  };
}

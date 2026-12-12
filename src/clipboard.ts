import { execFile, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

export function hashText(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

type LinuxClipboardTool = 'wl' | 'xclip' | 'xsel' | 'none';
let cachedLinuxTool: LinuxClipboardTool | null = null;

function detectLinuxClipboardTool(): LinuxClipboardTool {
  if (cachedLinuxTool) return cachedLinuxTool;
  const has = (bin: string): boolean => {
    const res = spawnSync('which', [bin], { stdio: 'ignore' });
    return res.status === 0;
  };
  if (process.env.WAYLAND_DISPLAY && has('wl-copy') && has('wl-paste')) {
    cachedLinuxTool = 'wl';
  } else if (has('xclip')) {
    cachedLinuxTool = 'xclip';
  } else if (has('xsel')) {
    cachedLinuxTool = 'xsel';
  } else if (has('wl-copy') && has('wl-paste')) {
    cachedLinuxTool = 'wl';
  } else {
    cachedLinuxTool = 'none';
  }
  return cachedLinuxTool;
}

function execFileAsync(
  file: string,
  args: string[],
  options: { env?: NodeJS.ProcessEnv; input?: string; timeout?: number } = {}
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      {
        env: options.env ?? process.env,
        timeout: options.timeout ?? 5000,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(`${err.message}${stderr ? `: ${stderr.trim()}` : ''}`));
          return;
        }
        resolve(stdout);
      }
    );
    if (options.input !== undefined && child.stdin) {
      child.stdin.write(options.input, 'utf8');
      child.stdin.end();
    }
  });
}

export async function readClipboard(): Promise<string> {
  if (process.platform === 'win32') {
    const psScript = [
      'Add-Type -AssemblyName PresentationCore',
      '$t = [System.Windows.Clipboard]::GetText()',
      'if ($null -eq $t) { $t = "" }',
      '$b = [System.Text.Encoding]::UTF8.GetBytes($t)',
      '[Console]::Out.Write([Convert]::ToBase64String($b))',
    ].join('; ');
    const b64 = await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-STA',
      '-Command',
      psScript,
    ]);
    const trimmed = b64.trim();
    if (!trimmed) return '';
    return Buffer.from(trimmed, 'base64').toString('utf8');
  }

  if (process.platform === 'darwin') {
    return execFileAsync('pbpaste', []);
  }

  const tool = detectLinuxClipboardTool();
  if (tool === 'wl') {
    return execFileAsync('wl-paste', ['--no-newline']);
  }
  if (tool === 'xclip') {
    return execFileAsync('xclip', ['-selection', 'clipboard', '-o']);
  }
  if (tool === 'xsel') {
    return execFileAsync('xsel', ['--clipboard', '--output']);
  }
  throw new Error('No clipboard utility found on Linux (install wl-clipboard, xclip, or xsel).');
}

export async function writeClipboard(text: string): Promise<void> {
  if (process.platform === 'win32') {
    const b64 = Buffer.from(text, 'utf8').toString('base64');
    const psScript = [
      'Add-Type -AssemblyName PresentationCore',
      '$b = [Convert]::FromBase64String($env:COMBAZATION_B64)',
      '$t = [System.Text.Encoding]::UTF8.GetString($b)',
      '[System.Windows.Clipboard]::SetText($t)',
    ].join('; ');
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-Command', psScript],
      {
        env: {
          ...process.env,
          COMBAZATION_B64: b64,
        },
      }
    );
    return;
  }

  if (process.platform === 'darwin') {
    await execFileAsync('pbcopy', [], { input: text });
    return;
  }

  const tool = detectLinuxClipboardTool();
  if (tool === 'wl') {
    await execFileAsync('wl-copy', [], { input: text });
    return;
  }
  if (tool === 'xclip') {
    await execFileAsync('xclip', ['-selection', 'clipboard'], { input: text });
    return;
  }
  if (tool === 'xsel') {
    await execFileAsync('xsel', ['--clipboard', '--input'], { input: text });
    return;
  }
  throw new Error('No clipboard utility found on Linux (install wl-clipboard, xclip, or xsel).');
}

export class ClipboardWatcher extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  private enabled = false;
  private polling = false;
  private lastHash = '';
  private ignoredHashes: Set<string> = new Set();

  markSelfWrite(text: string): string {
    const h = hashText(text);
    this.ignoredHashes.add(h);
    this.lastHash = h;
    if (this.ignoredHashes.size > 50) {
      const first = this.ignoredHashes.values().next().value;
      if (first) this.ignoredHashes.delete(first);
    }
    return h;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  async start(): Promise<void> {
    if (this.enabled) return;
    this.enabled = true;
    try {
      const initial = await readClipboard();
      this.lastHash = hashText(initial);
    } catch {
      this.lastHash = '';
    }

    this.timer = setInterval(() => {
      void this.tick();
    }, 700);
    this.timer.unref?.();
  }

  stop(): void {
    this.enabled = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async tick(): Promise<void> {
    if (!this.enabled || this.polling) return;
    this.polling = true;
    try {
      const current = await readClipboard();
      if (!current || !current.trim()) return;
      const h = hashText(current);
      if (h === this.lastHash) return;
      this.lastHash = h;
      if (this.ignoredHashes.has(h)) {
        return;
      }
      this.emit('change', { text: current, hash: h });
    } catch {
      // Transient clipboard lock on Windows when another app holds clipboard; ignore
    } finally {
      this.polling = false;
    }
  }
}

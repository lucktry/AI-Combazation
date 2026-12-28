import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomicFsync } from './gate-artifact';

export type VaultScheme = 'dpapi-aes-256-gcm' | 'local-aes-256-gcm';

interface VaultEntry {
  iv: string;
  tag: string;
  ciphertext: string;
  updatedAt: string;
}

interface VaultFile {
  version: number;
  scheme: VaultScheme;
  entries: Record<string, VaultEntry>;
}

const MASTER_KEY_BYTES = 32;
const IV_BYTES = 12;

function resolveVaultScheme(): VaultScheme {
  if (process.platform === 'win32' && process.env.AI_COMBAZATION_VAULT_MODE !== 'local-key') {
    return 'dpapi-aes-256-gcm';
  }
  return 'local-aes-256-gcm';
}

function dpapiProtectBase64(plainBytes: Buffer): string {
  const psScript = [
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.Security',
    '$b64 = [Console]::In.ReadToEnd().Trim()',
    '$raw = [Convert]::FromBase64String($b64)',
    '$enc = [System.Security.Cryptography.ProtectedData]::Protect($raw, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($enc))',
  ].join('; ');

  return execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', psScript],
    {
      input: plainBytes.toString('base64'),
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
    }
  ).trim();
}

function dpapiUnprotectBase64(protectedBase64: string): Buffer {
  const psScript = [
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.Security',
    '$b64 = [Console]::In.ReadToEnd().Trim()',
    '$enc = [Convert]::FromBase64String($b64)',
    '$raw = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($raw))',
  ].join('; ');

  const plainBase64 = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', psScript],
    {
      input: protectedBase64.trim(),
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
    }
  ).trim();

  return Buffer.from(plainBase64, 'base64');
}

function writeRestrictedFileAtomic(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(tmpPath, 0o600);
  } catch {
    // Best-effort on Windows
  }
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Best-effort on Windows
  }
}

export class CredentialVault {
  readonly dataDir: string;
  readonly vaultPath: string;
  readonly scheme: VaultScheme;
  private readonly dpapiKeyPath: string;
  private readonly localKeyPath: string;
  private readonly saltPath: string;
  private masterKey: Buffer | null = null;
  private vaultData: VaultFile | null = null;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.vaultPath = path.join(dataDir, 'vault.json');
    this.dpapiKeyPath = path.join(dataDir, 'vault.key.dpapi');
    this.localKeyPath = path.join(dataDir, 'vault.key');
    this.saltPath = path.join(dataDir, 'vault.salt');
    this.scheme = resolveVaultScheme();
  }

  isProtected(): boolean {
    return true;
  }

  makeRefId(prefix: 'agent' | 'provider', id: string): string {
    const clean = String(id || '').trim().replace(/[^a-zA-Z0-9._:-]/g, '_');
    return `${prefix}:${clean}`;
  }

  private ensureMasterKey(): Buffer {
    if (this.masterKey) {
      return this.masterKey;
    }

    fs.mkdirSync(this.dataDir, { recursive: true });

    if (this.scheme === 'dpapi-aes-256-gcm') {
      if (fs.existsSync(this.dpapiKeyPath)) {
        const protectedB64 = fs.readFileSync(this.dpapiKeyPath, 'utf8').trim();
        const key = dpapiUnprotectBase64(protectedB64);
        if (key.length !== MASTER_KEY_BYTES) {
          throw new Error('DPAPI vault master key has invalid length');
        }
        this.masterKey = key;
        return key;
      }
      const newKey = crypto.randomBytes(MASTER_KEY_BYTES);
      const protectedB64 = dpapiProtectBase64(newKey);
      writeRestrictedFileAtomic(this.dpapiKeyPath, protectedB64);
      this.masterKey = newKey;
      return newKey;
    }

    const passphrase = process.env.AI_COMBAZATION_VAULT_PASSPHRASE;
    if (passphrase && passphrase.length > 0) {
      let salt: Buffer;
      if (fs.existsSync(this.saltPath)) {
        salt = Buffer.from(fs.readFileSync(this.saltPath, 'utf8').trim(), 'hex');
      } else {
        salt = crypto.randomBytes(16);
        writeRestrictedFileAtomic(this.saltPath, salt.toString('hex'));
      }
      const derived = crypto.scryptSync(passphrase, salt, MASTER_KEY_BYTES);
      this.masterKey = derived;
      return derived;
    }

    if (fs.existsSync(this.localKeyPath)) {
      const hex = fs.readFileSync(this.localKeyPath, 'utf8').trim();
      const key = Buffer.from(hex, 'hex');
      if (key.length !== MASTER_KEY_BYTES) {
        throw new Error('Local vault master key has invalid length');
      }
      this.masterKey = key;
      return key;
    }

    const newKey = crypto.randomBytes(MASTER_KEY_BYTES);
    writeRestrictedFileAtomic(this.localKeyPath, newKey.toString('hex'));
    this.masterKey = newKey;
    return newKey;
  }

  private loadVault(): VaultFile {
    if (this.vaultData) {
      return this.vaultData;
    }

    if (fs.existsSync(this.vaultPath)) {
      const raw = fs.readFileSync(this.vaultPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<VaultFile>;
      if (parsed && typeof parsed === 'object') {
        const loaded: VaultFile = {
          version: typeof parsed.version === 'number' ? parsed.version : 1,
          scheme: parsed.scheme === 'dpapi-aes-256-gcm' || parsed.scheme === 'local-aes-256-gcm'
            ? parsed.scheme
            : this.scheme,
          entries: parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {},
        };
        this.vaultData = loaded;
        return loaded;
      }
    }

    const empty: VaultFile = {
      version: 1,
      scheme: this.scheme,
      entries: {},
    };
    this.vaultData = empty;
    return empty;
  }

  private saveVault(vault: VaultFile): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    writeFileAtomicFsync(this.vaultPath, JSON.stringify(vault, null, 2));
    try {
      fs.chmodSync(this.vaultPath, 0o600);
    } catch {
      // Best-effort on Windows
    }
  }

  setSecret(refId: string, plaintext: string): string {
    const cleanRef = String(refId || '').trim();
    if (!cleanRef) {
      return '';
    }
    const secret = String(plaintext || '');
    if (!secret.trim()) {
      this.deleteSecret(cleanRef);
      return '';
    }

    const key = this.ensureMasterKey();
    const vault = this.loadVault();
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();

    vault.scheme = this.scheme;
    vault.entries[cleanRef] = {
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: encrypted.toString('base64'),
      updatedAt: new Date().toISOString(),
    };
    this.saveVault(vault);
    return cleanRef;
  }

  getSecret(refId: string | undefined): string {
    const cleanRef = String(refId || '').trim();
    if (!cleanRef) {
      return '';
    }
    if (!fs.existsSync(this.vaultPath) && !this.vaultData) {
      return '';
    }
    const vault = this.loadVault();
    const entry = vault.entries[cleanRef];
    if (!entry) {
      return '';
    }
    const key = this.ensureMasterKey();
    const iv = Buffer.from(entry.iv, 'base64');
    const tag = Buffer.from(entry.tag, 'base64');
    const ciphertext = Buffer.from(entry.ciphertext, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  }

  hasSecret(refId: string | undefined): boolean {
    const cleanRef = String(refId || '').trim();
    if (!cleanRef) {
      return false;
    }
    if (!fs.existsSync(this.vaultPath) && !this.vaultData) {
      return false;
    }
    const vault = this.loadVault();
    return Boolean(vault.entries[cleanRef]);
  }

  deleteSecret(refId: string | undefined): void {
    const cleanRef = String(refId || '').trim();
    if (!cleanRef) {
      return;
    }
    if (!fs.existsSync(this.vaultPath) && !this.vaultData) {
      return;
    }
    const vault = this.loadVault();
    if (Object.prototype.hasOwnProperty.call(vault.entries, cleanRef)) {
      delete vault.entries[cleanRef];
      this.saveVault(vault);
    }
  }
}

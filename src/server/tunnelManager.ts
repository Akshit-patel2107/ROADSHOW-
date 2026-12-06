import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface TunnelStatus {
  enabledByEnv: boolean;
  binaryAvailable: boolean;
  binaryPath: string | null;
  status: 'disabled' | 'starting' | 'connected' | 'unavailable' | 'error';
  publicUrl: string | null;
  lastError: string | null;
  startedAt: string | null;
  limitations: string[];
}

const TUNNEL_LIMITATIONS = [
  'This laptop must remain powered on and awake while remote viewers access ROADSHADOW.',
  'An active internet connection is required while the tunnel is open.',
  'Cloudflare Quick Tunnel generates an ephemeral *.trycloudflare.com URL that changes on each restart.',
  'Video processing throughput and playback bandwidth depend on your laptop hardware and upload link.',
  'Quick Tunnel is intended for temporary demonstrations only — not permanent production hosting.',
];

export class TunnelManager {
  private readonly port: number;
  private proc: ChildProcess | null = null;
  private status: TunnelStatus['status'];
  private publicUrl: string | null = null;
  private lastError: string | null = null;
  private startedAt: string | null = null;
  private binaryPath: string | null = null;
  private binaryChecked = false;
  private readonly enabledByEnv: boolean;

  constructor(port: number) {
    this.port = port;
    this.enabledByEnv =
      process.env.REMOTE_ACCESS === 'true' || process.env.REMOTE_ACCESS === '1';
    this.status = 'disabled';
  }

  public async detectBinary(): Promise<string | null> {
    if (this.binaryChecked && this.binaryPath) return this.binaryPath;
    const configured = process.env.CLOUDFLARED_PATH?.trim();
    if (configured && fs.existsSync(configured)) {
      this.binaryPath = configured;
      this.binaryChecked = true;
      return this.binaryPath;
    }

    const candidates = [
      'cloudflared',
      'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
      'C:\\Program Files\\cloudflared\\cloudflared.exe',
    ];
    for (const candidate of candidates) {
      try {
        await execFileAsync(candidate, ['--version'], { timeout: 3000 });
        this.binaryPath = candidate;
        this.binaryChecked = true;
        return candidate;
      } catch {
        // Continue
      }
    }
    this.binaryChecked = true;
    this.binaryPath = null;
    return null;
  }

  public async getStatus(): Promise<TunnelStatus> {
    const bin = await this.detectBinary();
    const effectiveStatus =
      this.proc && this.status === 'connected'
        ? 'connected'
        : this.proc && this.status === 'starting'
          ? 'starting'
          : !bin && this.status === 'disabled'
            ? 'unavailable'
            : this.status;

    return {
      enabledByEnv: this.enabledByEnv,
      binaryAvailable: Boolean(bin),
      binaryPath: bin,
      status: effectiveStatus,
      publicUrl: this.publicUrl,
      lastError: this.lastError,
      startedAt: this.startedAt,
      limitations: TUNNEL_LIMITATIONS,
    };
  }

  public async start(): Promise<TunnelStatus> {
    if (this.proc) {
      return this.getStatus();
    }
    const bin = await this.detectBinary();
    if (!bin) {
      this.status = 'unavailable';
      this.lastError =
        'cloudflared CLI is not installed on this device. Install via "winget install Cloudflare.cloudflared" to enable optional temporary Quick Tunnels. Local mode works without it.';
      return this.getStatus();
    }

    this.status = 'starting';
    this.publicUrl = null;
    this.lastError = null;
    this.startedAt = new Date().toISOString();

    const child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${this.port}`], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.proc = child;

    const handleChunk = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      const match = text.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
      if (match) {
        this.publicUrl = match[0];
        this.status = 'connected';
        this.lastError = null;
      }
    };

    child.stdout?.on('data', handleChunk);
    child.stderr?.on('data', handleChunk);
    child.on('error', (err) => {
      this.status = 'error';
      this.lastError = err.message;
      this.proc = null;
    });
    child.on('exit', (code) => {
      if (this.status !== 'disabled') {
        if (!this.publicUrl && code !== 0) {
          this.status = 'error';
          this.lastError = `cloudflared exited with code ${code ?? 'unknown'}.`;
        } else {
          this.status = 'disabled';
        }
      }
      this.proc = null;
      this.publicUrl = null;
    });

    // Wait briefly (up to 6s) for URL announcement before returning initial status
    for (let i = 0; i < 20; i += 1) {
      if (this.publicUrl || (this.status as string) === 'error' || !this.proc) break;
      await new Promise((r) => setTimeout(r, 300));
    }

    return this.getStatus();
  }

  public stop(): void {
    this.status = 'disabled';
    this.publicUrl = null;
    this.lastError = null;
    if (this.proc) {
      try {
        this.proc.kill('SIGTERM');
      } catch {
        // Ignore
      }
      this.proc = null;
    }
  }
}

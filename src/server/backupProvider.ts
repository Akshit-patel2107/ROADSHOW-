import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { computeFileSha256 } from './localStorageManager';

export interface BackupProviderObject {
  objectKey: string;
  backupId: string;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
}

export interface BackupProvider {
  readonly providerName: string;
  isConfigured(): boolean;
  upload(
    localFilePath: string,
    objectKey: string,
    expectedSha256: string
  ): Promise<{ ok: boolean; objectKey: string; verifiedSha256: string; sizeBytes: number }>;
  download(
    objectKey: string,
    destinationPath: string
  ): Promise<{ ok: boolean; sha256: string; sizeBytes: number }>;
  listBackups(): Promise<BackupProviderObject[]>;
  verify(
    objectKey: string,
    expectedSha256: string
  ): Promise<{ valid: boolean; actualSha256?: string; error?: string }>;
  deleteBackup(objectKey: string): Promise<boolean>;
}

export interface CloudBackupConfig {
  enabled: boolean;
  provider: string;
  bucket: string;
  region: string;
  prefix: string;
  endpoint: string;
  accessKey: string;
  secretKey: string;
  includeOriginals: boolean;
}

export function readCloudBackupConfigFromEnv(): CloudBackupConfig {
  const enabled = String(process.env.BACKUP_ENABLED || 'false').toLowerCase() === 'true';
  const provider = String(process.env.BACKUP_PROVIDER || '').trim();
  const bucket = String(process.env.BACKUP_BUCKET || '').trim();
  const region = String(process.env.BACKUP_REGION || 'us-east-1').trim() || 'us-east-1';
  const rawPrefix = String(process.env.BACKUP_PREFIX || 'roadshadow/').trim() || 'roadshadow/';
  const prefix = rawPrefix.endsWith('/') ? rawPrefix : `${rawPrefix}/`;
  const endpoint = String(process.env.BACKUP_ENDPOINT || '').trim().replace(/\/+$/, '');
  const accessKey = String(process.env.BACKUP_ACCESS_KEY || '').trim();
  const secretKey = String(process.env.BACKUP_SECRET_KEY || '').trim();
  const includeOriginals =
    String(process.env.BACKUP_INCLUDE_ORIGINALS || 'false').toLowerCase() === 'true';

  return {
    enabled,
    provider,
    bucket,
    region,
    prefix,
    endpoint,
    accessKey,
    secretKey,
    includeOriginals,
  };
}

/** Local filesystem BackupProvider anchored under ROADSHADOW_DATA/backups/. */
export class LocalBackupProvider implements BackupProvider {
  public readonly providerName = 'local';
  private readonly backupsRoot: string;

  constructor(backupsRoot: string) {
    this.backupsRoot = path.resolve(backupsRoot);
  }

  public isConfigured(): boolean {
    return true;
  }

  private resolveObject(objectKey: string): string {
    const cleanRel = objectKey.replace(/^\/+/, '').replace(/\.\./g, '_');
    const resolved = path.resolve(this.backupsRoot, cleanRel);
    if (!resolved.startsWith(this.backupsRoot + path.sep) && resolved !== this.backupsRoot) {
      throw new Error('Invalid local backup object key.');
    }
    return resolved;
  }

  public async upload(localFilePath: string, objectKey: string, expectedSha256: string) {
    const target = this.resolveObject(objectKey);
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    await fs.promises.copyFile(localFilePath, target);
    const verifiedSha256 = await computeFileSha256(target);
    if (expectedSha256 && verifiedSha256 !== expectedSha256) {
      await fs.promises.unlink(target).catch(() => {});
      throw new Error('Local backup verification failed: SHA-256 mismatch.');
    }
    const stat = await fs.promises.stat(target);
    return { ok: true, objectKey, verifiedSha256, sizeBytes: stat.size };
  }

  public async download(objectKey: string, destinationPath: string) {
    const src = this.resolveObject(objectKey);
    if (!fs.existsSync(src)) {
      throw new Error(`Backup object missing locally: ${objectKey}`);
    }
    await fs.promises.mkdir(path.dirname(destinationPath), { recursive: true });
    await fs.promises.copyFile(src, destinationPath);
    const sha256 = await computeFileSha256(destinationPath);
    const stat = await fs.promises.stat(destinationPath);
    return { ok: true, sha256, sizeBytes: stat.size };
  }

  public async listBackups(): Promise<BackupProviderObject[]> {
    const out: BackupProviderObject[] = [];
    if (!fs.existsSync(this.backupsRoot)) return out;
    const entries = await fs.promises.readdir(this.backupsRoot, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (!ent.isDirectory() || !ent.name.startsWith('bkp_')) continue;
      const manifestPath = path.join(this.backupsRoot, ent.name, 'manifest.json');
      if (!fs.existsSync(manifestPath)) continue;
      try {
        const m = JSON.parse(await fs.promises.readFile(manifestPath, 'utf8')) as {
          backupId?: string;
          totalBytes?: number;
          dbSha256?: string;
          createdAt?: string;
        };
        out.push({
          objectKey: `${ent.name}/roadshadow.db`,
          backupId: m.backupId || ent.name,
          sizeBytes: Number(m.totalBytes || 0),
          sha256: String(m.dbSha256 || ''),
          createdAt: String(m.createdAt || ''),
        });
      } catch {
        // Skip unreadable manifest
      }
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async verify(objectKey: string, expectedSha256: string) {
    const src = this.resolveObject(objectKey);
    if (!fs.existsSync(src)) {
      return { valid: false, error: 'Local backup file missing.' };
    }
    const actualSha256 = await computeFileSha256(src);
    if (expectedSha256 && actualSha256 !== expectedSha256) {
      return { valid: false, actualSha256, error: 'SHA-256 checksum mismatch' };
    }
    return { valid: true, actualSha256 };
  }

  public async deleteBackup(objectKey: string): Promise<boolean> {
    const target = this.resolveObject(objectKey);
    const existing = await this.listBackups();
    if (existing.length <= 1) {
      throw new Error('Safety guard: refusing to delete the latest remaining valid backup.');
    }
    if (!fs.existsSync(target)) return false;
    await fs.promises.unlink(target);
    return true;
  }
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function getSigV4SigningKey(secretKey: string, dateStamp: string, region: string, service = 's3'): Buffer {
  const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  return hmacSha256(kService, 'aws4_request');
}

/**
 * Optional S3-compatible BackupProvider (AWS S3, Cloudflare R2, MinIO, Wasabi, Backblaze B2).
 * Uses Node crypto AWS Signature v4 + fetch; never fabricates credentials or endpoints.
 */
export class S3CompatibleBackupProvider implements BackupProvider {
  public readonly providerName: string;
  private readonly cfg: CloudBackupConfig;

  constructor(cfg: CloudBackupConfig = readCloudBackupConfigFromEnv()) {
    this.cfg = cfg;
    this.providerName = cfg.provider || 's3';
  }

  public isConfigured(): boolean {
    return Boolean(
      this.cfg.enabled &&
        this.cfg.provider &&
        this.cfg.bucket &&
        this.cfg.accessKey &&
        this.cfg.secretKey
    );
  }

  public getSafeStatus() {
    return {
      enabled: this.cfg.enabled,
      configured: this.isConfigured(),
      provider: this.cfg.provider || null,
      bucket: this.cfg.bucket || null,
      region: this.cfg.region || null,
      prefix: this.cfg.prefix,
      endpointConfigured: Boolean(this.cfg.endpoint),
      includeOriginals: this.cfg.includeOriginals,
    };
  }

  private buildObjectUrl(objectKey: string): URL {
    if (!this.isConfigured()) {
      throw new Error('Cloud backup provider is disabled or missing BACKUP_* configuration.');
    }
    const cleanKey = objectKey.replace(/^\/+/, '');
    const fullKey = cleanKey.startsWith(this.cfg.prefix) ? cleanKey : `${this.cfg.prefix}${cleanKey}`;
    const base = this.cfg.endpoint
      ? `${this.cfg.endpoint}/${encodeURIComponent(this.cfg.bucket)}`
      : `https://${encodeURIComponent(this.cfg.bucket)}.s3.${encodeURIComponent(this.cfg.region)}.amazonaws.com`;
    const encodedKey = fullKey
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    return new URL(`${base}/${encodedKey}`);
  }

  private signRequest(
    method: 'PUT' | 'GET' | 'HEAD' | 'DELETE',
    url: URL,
    payloadSha256Hex: string,
    extraHeaders: Record<string, string> = {}
  ): Record<string, string> {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const headersMap: Record<string, string> = {
      host: url.host,
      'x-amz-content-sha256': payloadSha256Hex,
      'x-amz-date': amzDate,
    };
    for (const [k, v] of Object.entries(extraHeaders)) {
      headersMap[k.toLowerCase()] = v;
    }

    const sortedKeys = Object.keys(headersMap).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${headersMap[k].trim()}\n`).join('');
    const signedHeaders = sortedKeys.join(';');
    const canonicalQuery = Array.from(url.searchParams.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
    const canonicalRequest = [
      method,
      url.pathname,
      canonicalQuery,
      canonicalHeaders,
      signedHeaders,
      payloadSha256Hex,
    ].join('\n');

    const credentialScope = `${dateStamp}/${this.cfg.region}/s3/aws4_request`;
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join(
      '\n'
    );
    const signingKey = getSigV4SigningKey(this.cfg.secretKey, dateStamp, this.cfg.region, 's3');
    const signature = crypto.createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');

    return {
      ...extraHeaders,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadSha256Hex,
      Authorization: `AWS4-HMAC-SHA256 Credential=${this.cfg.accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
  }

  public async upload(localFilePath: string, objectKey: string, expectedSha256: string) {
    const bytes = await fs.promises.readFile(localFilePath);
    const actualSha = sha256Hex(bytes);
    if (expectedSha256 && actualSha !== expectedSha256) {
      throw new Error('Local snapshot checksum mismatch before cloud upload.');
    }
    const url = this.buildObjectUrl(objectKey);
    const headers = this.signRequest('PUT', url, actualSha, {
      'content-type': 'application/octet-stream',
      'x-amz-meta-roadshadow-sha256': actualSha,
    });
    const resp = await fetch(url.toString(), {
      method: 'PUT',
      headers,
      body: bytes,
      signal: AbortSignal.timeout(45000),
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`Cloud backup upload failed (HTTP ${resp.status}): ${errText.slice(0, 160)}`);
    }

    // Read-after-write verification via HEAD
    const verifyRes = await this.verify(objectKey, actualSha);
    if (!verifyRes.valid) {
      throw new Error(verifyRes.error || 'Cloud backup object verification failed after upload.');
    }
    return {
      ok: true,
      objectKey: url.pathname.replace(/^\/+/, ''),
      verifiedSha256: actualSha,
      sizeBytes: bytes.length,
    };
  }

  public async download(objectKey: string, destinationPath: string) {
    const url = this.buildObjectUrl(objectKey);
    const emptyHash = sha256Hex('');
    const headers = this.signRequest('GET', url, emptyHash);
    const resp = await fetch(url.toString(), {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(45000),
    });
    if (!resp.ok) {
      throw new Error(`Cloud backup download failed (HTTP ${resp.status}).`);
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    await fs.promises.mkdir(path.dirname(destinationPath), { recursive: true });
    await fs.promises.writeFile(destinationPath, buf);
    const sha256 = sha256Hex(buf);
    return { ok: true, sha256, sizeBytes: buf.length };
  }

  public async listBackups(): Promise<BackupProviderObject[]> {
    if (!this.isConfigured()) return [];
    const base = this.cfg.endpoint
      ? `${this.cfg.endpoint}/${encodeURIComponent(this.cfg.bucket)}`
      : `https://${encodeURIComponent(this.cfg.bucket)}.s3.${encodeURIComponent(this.cfg.region)}.amazonaws.com`;
    const url = new URL(`${base}/`);
    url.searchParams.set('list-type', '2');
    url.searchParams.set('prefix', this.cfg.prefix);
    const emptyHash = sha256Hex('');
    const headers = this.signRequest('GET', url, emptyHash);
    const resp = await fetch(url.toString(), { headers, signal: AbortSignal.timeout(15000) });
    if (!resp.ok) {
      throw new Error(`Cloud backup list failed (HTTP ${resp.status}).`);
    }
    const xml = await resp.text();
    const out: BackupProviderObject[] = [];
    const keyMatches = Array.from(xml.matchAll(/<Key>([^<]+)<\/Key>/g)).map((m) => m[1]);
    const sizeMatches = Array.from(xml.matchAll(/<Size>(\d+)<\/Size>/g)).map((m) => Number(m[1]));
    const modMatches = Array.from(xml.matchAll(/<LastModified>([^<]+)<\/LastModified>/g)).map(
      (m) => m[1]
    );
    keyMatches.forEach((k, i) => {
      out.push({
        objectKey: k,
        backupId: path.basename(path.dirname(k)) || k,
        sizeBytes: sizeMatches[i] || 0,
        sha256: '',
        createdAt: modMatches[i] || '',
      });
    });
    return out;
  }

  public async verify(objectKey: string, expectedSha256: string) {
    if (!this.isConfigured()) {
      return { valid: false, error: 'Cloud backup provider not configured.' };
    }
    const url = this.buildObjectUrl(objectKey);
    const emptyHash = sha256Hex('');
    const headers = this.signRequest('HEAD', url, emptyHash);
    const resp = await fetch(url.toString(), {
      method: 'HEAD',
      headers,
      signal: AbortSignal.timeout(15000),
    });
    if (!resp.ok) {
      return { valid: false, error: `Cloud object unreachable (HTTP ${resp.status}).` };
    }
    const metaSha = resp.headers.get('x-amz-meta-roadshadow-sha256') || '';
    if (expectedSha256 && metaSha && metaSha !== expectedSha256) {
      return { valid: false, actualSha256: metaSha, error: 'Cloud SHA-256 metadata mismatch.' };
    }
    return { valid: true, actualSha256: metaSha || expectedSha256 };
  }

  public async deleteBackup(objectKey: string): Promise<boolean> {
    if (!this.isConfigured()) return false;
    const url = this.buildObjectUrl(objectKey);
    const emptyHash = sha256Hex('');
    const headers = this.signRequest('DELETE', url, emptyHash);
    const resp = await fetch(url.toString(), {
      method: 'DELETE',
      headers,
      signal: AbortSignal.timeout(15000),
    });
    return resp.ok;
  }
}

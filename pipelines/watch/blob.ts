import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AwsClient } from "aws4fetch";

export interface BlobStore {
  get(key: string): Promise<string | null>;
  put(key: string, text: string): Promise<void>;
}

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

export function blobKey(url: string): string {
  return createHash("sha256").update(url).digest("hex");
}

export function r2ConfigFromEnv(env: Record<string, string | undefined> = process.env): R2Config {
  const need = (name: string): string => {
    const value = env[name];
    if (!value) throw new Error(`${name} is not set; the page watcher needs it to reach the R2 bucket`);
    return value;
  };
  return { accountId: need("R2_ACCOUNT_ID"), accessKeyId: need("R2_ACCESS_KEY_ID"), secretAccessKey: need("R2_SECRET_ACCESS_KEY"), bucket: need("R2_BUCKET") };
}

export class MemoryBlobStore implements BlobStore {
  private readonly blobs = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.blobs.get(key) ?? null;
  }
  async put(key: string, text: string): Promise<void> {
    this.blobs.set(key, text);
  }
}

export class DiskBlobStore implements BlobStore {
  constructor(private readonly dir: string) {}
  async get(key: string): Promise<string | null> {
    const path = join(this.dir, key);
    return existsSync(path) ? readFileSync(path, "utf-8") : null;
  }
  async put(key: string, text: string): Promise<void> {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, key), text);
  }
}

export class R2BlobStore implements BlobStore {
  private readonly client: AwsClient;

  constructor(
    private readonly config: R2Config,
    private readonly fetchFn: (request: Request) => Promise<Response> = (request) => fetch(request),
  ) {
    this.client = new AwsClient({ accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey, service: "s3", region: "auto" });
  }

  private url(key: string): string {
    return `https://${this.config.accountId}.r2.cloudflarestorage.com/${this.config.bucket}/${key}`;
  }

  async get(key: string): Promise<string | null> {
    const response = await this.fetchFn(await this.client.sign(this.url(key), { method: "GET" }));
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`R2 GET ${key} failed: ${response.status} ${await response.text()}`);
    return response.text();
  }

  async put(key: string, text: string): Promise<void> {
    const response = await this.fetchFn(await this.client.sign(this.url(key), { method: "PUT", body: text, headers: { "content-type": "text/plain; charset=utf-8" } }));
    if (!response.ok) throw new Error(`R2 PUT ${key} failed: ${response.status} ${await response.text()}`);
  }
}

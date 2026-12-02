import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blobKey, DiskBlobStore, R2BlobStore, r2ConfigFromEnv } from "./blob.js";

const CONFIG = { accountId: "acct", accessKeyId: "AKID", secretAccessKey: "secret", bucket: "watch-pages" };

test("a page's key is the SHA-256 of its URL", () => {
  assert.match(blobKey("https://x"), /^[0-9a-f]{64}$/);
  assert.notEqual(blobKey("https://x"), blobKey("https://y"));
});

test("the disk store returns null for a missing page and the text after a put", async () => {
  const store = new DiskBlobStore(mkdtempSync(join(tmpdir(), "blobs-")));
  assert.equal(await store.get("k"), null);
  await store.put("k", "Annual Fee $95");
  assert.equal(await store.get("k"), "Annual Fee $95");
});

test("R2 puts are signed requests to the bucket's S3 endpoint", async () => {
  const seen: Request[] = [];
  const store = new R2BlobStore(CONFIG, async (request) => {
    seen.push(request);
    return new Response("", { status: 200 });
  });
  await store.put("abc", "text");
  assert.equal(seen[0].method, "PUT");
  assert.equal(seen[0].url, "https://acct.r2.cloudflarestorage.com/watch-pages/abc");
  assert.match(seen[0].headers.get("authorization") ?? "", /^AWS4-HMAC-SHA256 /);
});

test("an R2 404 is a missing page", async () => {
  const store = new R2BlobStore(CONFIG, async () => new Response("", { status: 404 }));
  assert.equal(await store.get("abc"), null);
});

test("other R2 errors fail loudly", async () => {
  const store = new R2BlobStore(CONFIG, async () => new Response("denied", { status: 403 }));
  await assert.rejects(store.get("abc"), /R2 GET abc failed: 403/);
});

test("a missing R2 setting is named", () => {
  assert.throws(() => r2ConfigFromEnv({ R2_ACCOUNT_ID: "a", R2_ACCESS_KEY_ID: "b", R2_SECRET_ACCESS_KEY: "c" }), /R2_BUCKET/);
});

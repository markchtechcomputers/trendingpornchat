// Chat media storage: prefer the existing Forge storage when configured;
// otherwise use this app's dedicated Supabase bucket. No MANUS credentials required.

import { ENV } from "./_core/env";

function getForgeConfig() {
  if (!ENV.forgeApiUrl || !ENV.forgeApiKey) return null;
  return { forgeUrl: ENV.forgeApiUrl.replace(/\/+$/, ""), forgeKey: ENV.forgeApiKey };
}

function normalizeKey(relKey: string): string {
  return relKey.replace(/^\/+/, "");
}

function ensureSpacePrefix(relKey: string, prefix: "public/" | "private/"): string {
  const normalized = normalizeKey(relKey);
  if (normalized.startsWith(prefix)) return normalized;
  if (normalized.startsWith("public/") || normalized.startsWith("private/")) {
    throw new Error(`Storage key "${normalized}" conflicts with target space "${prefix}"`);
  }
  return `${prefix}${normalized}`;
}

function appendHashSuffix(relKey: string): string {
  const hash = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  const lastDot = relKey.lastIndexOf(".");
  if (lastDot === -1) return `${relKey}_${hash}`;
  return `${relKey.slice(0, lastDot)}_${hash}${relKey.slice(lastDot)}`;
}

async function uploadToForge(key: string, data: Buffer | Uint8Array | string, contentType: string) {
  const config = getForgeConfig();
  if (!config) throw new Error("Forge storage is not configured.");
  const presignUrl = new URL("v1/storage/presign/put", config.forgeUrl + "/");
  presignUrl.searchParams.set("path", key);
  const presignResp = await fetch(presignUrl, { headers: { Authorization: `Bearer ${config.forgeKey}` } });
  if (!presignResp.ok) {
    const msg = await presignResp.text().catch(() => presignResp.statusText);
    throw new Error(`Storage presign failed (${presignResp.status}): ${msg}`);
  }
  const { url: s3Url } = (await presignResp.json()) as { url: string };
  if (!s3Url) throw new Error("Forge returned empty presign URL");
  const blob = typeof data === "string" ? new Blob([data], { type: contentType }) : new Blob([data as any], { type: contentType });
  const uploadResp = await fetch(s3Url, { method: "PUT", headers: { "Content-Type": contentType }, body: blob });
  if (!uploadResp.ok) throw new Error(`Storage upload to S3 failed (${uploadResp.status})`);
  return { key, url: `/manus-storage/${key}` };
}

async function uploadToSupabase(key: string, data: Buffer | Uint8Array | string, contentType: string) {
  const baseUrl = ENV.supabaseUrl.replace(/\/+$/, "");
  const serviceKey = ENV.supabaseSecretKey || ENV.supabaseServiceRoleKey;
  if (!baseUrl || !serviceKey) {
    throw new Error("Chat media storage is not configured: add SUPABASE_SECRET_KEY to the chat service environment.");
  }
  const objectKey = key.replace(/^public\//, "");
  const encodedPath = objectKey.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(`${baseUrl}/storage/v1/object/chat-media/${encodedPath}`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": contentType,
      "x-upsert": "false",
    },
    body: typeof data === "string" ? data : data as any,
  });
  if (!response.ok) {
    const msg = await response.text().catch(() => response.statusText);
    throw new Error(`Chat media upload failed (${response.status}): ${msg}`);
  }
  return { key, url: `${baseUrl}/storage/v1/object/public/chat-media/${encodedPath}` };
}

export async function storagePut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType = "application/octet-stream",
): Promise<{ key: string; url: string }> {
  const key = appendHashSuffix(normalizeKey(relKey));
  if (getForgeConfig()) return uploadToForge(key, data, contentType);
  return uploadToSupabase(key, data, contentType);
}

export async function storagePutPublic(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType = "application/octet-stream",
): Promise<{ key: string; url: string }> {
  return storagePut(ensureSpacePrefix(relKey, "public/"), data, contentType);
}

export async function storagePutPrivate(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType = "application/octet-stream",
): Promise<{ key: string }> {
  const { key } = await storagePut(ensureSpacePrefix(relKey, "private/"), data, contentType);
  return { key };
}

export async function storageGet(relKey: string): Promise<{ key: string; url: string }> {
  const key = normalizeKey(relKey);
  return { key, url: `/manus-storage/${key}` };
}

export async function storageGetSignedUrl(relKey: string, expiresSeconds?: number): Promise<string> {
  const config = getForgeConfig();
  if (!config) throw new Error("Signed private media links require Forge storage configuration.");
  const key = normalizeKey(relKey);
  const getUrl = new URL("v1/storage/presign/get", config.forgeUrl + "/");
  getUrl.searchParams.set("path", key);
  if (typeof expiresSeconds === "number" && Number.isFinite(expiresSeconds) && expiresSeconds > 0) {
    getUrl.searchParams.set("expires", String(Math.min(3600, Math.max(60, Math.floor(expiresSeconds)))));
  }
  const resp = await fetch(getUrl, { headers: { Authorization: `Bearer ${config.forgeKey}` } });
  if (!resp.ok) {
    const msg = await resp.text().catch(() => resp.statusText);
    throw new Error(`Storage signed URL failed (${resp.status}): ${msg}`);
  }
  const { url } = (await resp.json()) as { url: string };
  if (!url) throw new Error("Storage did not return a download URL");
  return url;
}

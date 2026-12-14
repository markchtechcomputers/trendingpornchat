import { createCipheriv, createECDH, createHmac, createPrivateKey, createSign, randomBytes } from "node:crypto";
import { ENV } from "./_core/env";
import { deletePushSubscription, getPushSubscriptions, type StoredPushSubscription } from "./db";

type PushPayload = { title: string; body: string; url?: string; tag?: string };

export function isValidPushEndpoint(value: string) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/\\.$/, "");
    if (url.protocol !== "https:" || url.username || url.password) return false;

    // Chrome on Android uses Google's FCM Web Push endpoint. Accept the
    // documented FCM host and Google API subdomains; also retain the
    // standard Mozilla, Apple, Windows and Opera browser push services.
    return host === "fcm.googleapis.com" ||
      host === "android.googleapis.com" ||
      host === "googleapis.com" ||
      host.endsWith(".googleapis.com") ||
      host === "push.services.mozilla.com" ||
      host.endsWith(".push.services.mozilla.com") ||
      host.endsWith(".push.apple.com") ||
      host.endsWith(".notify.windows.com") ||
      host.endsWith(".push.services.opera.com");
  } catch {
    return false;
  }
}


function decode(value: string) {
  return Buffer.from(value, "base64url");
}

function encode(value: Buffer) {
  return value.toString("base64url");
}

function hmac(key: Buffer, value: Buffer) {
  return createHmac("sha256", key).update(value).digest();
}

function hkdfExpand(prk: Buffer, info: Buffer, length: number) {
  const blocks: Buffer[] = [];
  let previous: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  for (let counter = 1; Buffer.concat(blocks).length < length; counter++) {
    previous = hmac(prk, Buffer.concat([previous, info, Buffer.from([counter])]));
    blocks.push(previous);
  }
  return Buffer.concat(blocks).subarray(0, length);
}

function vapidAuthorization(endpoint: string) {
  const publicKey = ENV.pushVapidPublicKey;
  const privateKey = ENV.pushVapidPrivateKey;
  if (!publicKey || !privateKey) throw new Error("VAPID keys are not configured.");
  const rawPublic = decode(publicKey);
  const rawPrivate = decode(privateKey);
  if (rawPublic.length !== 65 || rawPrivate.length !== 32) throw new Error("VAPID keys must be valid P-256 keys.");
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: encode(rawPublic.subarray(1, 33)),
    y: encode(rawPublic.subarray(33, 65)),
    d: encode(rawPrivate),
  };
  const key = createPrivateKey({ key: jwk, format: "jwk" });
  const audience = new URL(endpoint).origin;
  const header = encode(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = encode(Buffer.from(JSON.stringify({
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: ENV.pushVapidSubject,
  })));
  const unsigned = `${header}.${claims}`;
  const signer = createSign("SHA256");
  signer.update(unsigned);
  signer.end();
  const signature = signer.sign({ key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${encode(signature)}, k=${publicKey}`;
}

function encryptPayload(subscription: StoredPushSubscription, payload: PushPayload) {
  const userPublic = decode(subscription.keys.p256dh);
  const authSecret = decode(subscription.keys.auth);
  if (userPublic.length !== 65 || authSecret.length < 16) throw new Error("Invalid push subscription keys.");

  const ecdh = createECDH("prime256v1");
  const serverPublic = ecdh.generateKeys();
  const sharedSecret = ecdh.computeSecret(userPublic);
  const authPrk = hmac(authSecret, sharedSecret);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), userPublic, serverPublic]);
  const inputKeyMaterial = hkdfExpand(authPrk, keyInfo, 32);

  const salt = randomBytes(16);
  const prk = hmac(salt, inputKeyMaterial);
  const contentKey = hkdfExpand(prk, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdfExpand(prk, Buffer.from("Content-Encoding: nonce\0"), 12);
  const plaintext = Buffer.concat([Buffer.from(JSON.stringify(payload)), Buffer.from([2])]);
  const cipher = createCipheriv("aes-128-gcm", contentKey, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header[20] = serverPublic.length;
  return Buffer.concat([header, serverPublic, ciphertext]);
}

async function sendOne(subscription: StoredPushSubscription, payload: PushPayload) {
  if (!isValidPushEndpoint(subscription.endpoint)) throw new Error("Unsupported browser push endpoint.");
  const response = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: vapidAuthorization(subscription.endpoint),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "86400",
      Urgency: "normal",
    },
    body: encryptPayload(subscription, payload),
    signal: AbortSignal.timeout(10000),
  });
  return response.status;
}

export async function notifyPushSubscribers(payload: PushPayload, excludeUserId?: number, onlyUserIds?: number[]) {
  if (!ENV.pushVapidPublicKey || !ENV.pushVapidPrivateKey) {
    console.warn("[Push] VAPID keys are not configured; notifications are disabled.");
    return;
  }
  const subscriptions = await getPushSubscriptions(onlyUserIds);
  const targets = subscriptions.filter(item => item.userId !== excludeUserId);
  await Promise.allSettled(targets.map(async ({ userId, subscription }) => {
    try {
      const status = await sendOne(subscription, payload);
      if (status === 404 || status === 410) {
        await deletePushSubscription(userId, subscription.endpoint);
      } else if (status < 200 || status >= 300) {
        console.warn(`[Push] Delivery failed with status ${status}.`);
      }
    } catch (error) {
      console.warn("[Push] Could not deliver a notification:", error instanceof Error ? error.message : error);
    }
  }));
}

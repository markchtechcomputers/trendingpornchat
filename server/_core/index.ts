import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { ENV } from "./env";
import { createHmac, timingSafeEqual } from "node:crypto";
import { recordPaystackDatingCharge, recordPaystackDatingSubscription, findDatingSubscriptionByEmail } from "../db";

async function startServer() {
  const app = express();
  const server = createServer(app);
  // Paystack sends signed JSON webhooks. Register raw-body handler before express.json.
  app.post("/api/paystack/webhook", express.raw({ type: "application/json", limit: "1mb" }), async (req, res) => {
    const secret = ENV.paystackSecretKey;
    if (!secret) return res.status(503).json({ error: "Paystack API secret is not configured." });
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
    const modernSignature = req.header("paystack-signature") || "";
    const legacySignature = req.header("x-paystack-signature") || "";
    let signatureValid = false;
    if (modernSignature) {
      const webhookSecret = ENV.paystackWebhookSecret;
      if (!webhookSecret) return res.status(503).json({ error: "Paystack webhook signing secret is not configured." });
      let timestamp: number | null = null;
      const signatures: string[] = [];
      for (const part of modernSignature.split(",")) {
        const separator = part.indexOf("=");
        if (separator < 0) continue;
        const key = part.slice(0, separator).trim();
        const value = part.slice(separator + 1).trim();
        if (key === "t") {
          if (timestamp !== null || !/^\d+$/.test(value)) return res.status(401).json({ error: "Invalid webhook timestamp." });
          timestamp = Number(value);
        } else if (key === "v1") {
          const colon = value.indexOf(":");
          if (colon >= 0) signatures.push(value.slice(colon + 1));
        }
      }
      if (timestamp === null || Math.abs(Math.floor(Date.now() / 1000) - timestamp) > 300) {
        return res.status(401).json({ error: "Expired webhook signature." });
      }
      const expected = createHmac("sha512", webhookSecret).update(String(timestamp) + ".").update(raw).digest();
      signatureValid = signatures.some(value => {
        if (!/^[a-f0-9]{128}$/.test(value)) return false;
        const supplied = Buffer.from(value, "hex");
        return supplied.length === expected.length && timingSafeEqual(supplied, expected);
      });
    } else if (legacySignature) {
      const expected = createHmac("sha512", secret).update(raw).digest();
      if (/^[a-f0-9]{128}$/i.test(legacySignature)) {
        const supplied = Buffer.from(legacySignature, "hex");
        signatureValid = supplied.length === expected.length && timingSafeEqual(supplied, expected);
      }
    }
    if (!signatureValid) return res.status(401).json({ error: "Invalid webhook signature." });
    let event: any;
    try { event = JSON.parse(raw.toString("utf8")); }
    catch { return res.status(400).json({ error: "Invalid JSON payload." }); }
    const data = event.data || {};
    if (event?.event === "subscription.create") {
      try {
        const subscriptionCode = String(data.subscription_code || data.subscription?.subscription_code || "");
        if (!subscriptionCode) return res.status(200).json({ received: true, ignored: true });
        const response = await fetch("https://api.paystack.co/subscription/" + encodeURIComponent(subscriptionCode), {
          headers: { Authorization: "Bearer " + secret, Accept: "application/json" },
          signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) throw new Error("Paystack subscription verification failed.");
        const verified = await response.json() as { status?: boolean; data?: any };
        const subscription = verified.data;
        const email = String(subscription?.customer?.email || data.customer?.email || "").trim().toLowerCase();
        const planCode = String(subscription?.plan?.plan_code || data.plan?.plan_code || "");
        if (!ENV.paystackDatingPlanCode) return res.status(503).json({ error: "Dating Paystack plan code is not configured." });
        if (!verified.status || !email || planCode !== ENV.paystackDatingPlanCode || Number(subscription?.amount) !== 19000 || subscription?.plan?.currency !== "KES" || !["active","non-renewing"].includes(String(subscription?.status || ""))) {
          return res.status(200).json({ received: true, eligible: false, reason: "subscription_mismatch" });
        }
        const stored = await recordPaystackDatingSubscription({
          eventKey: "subscription.create:" + subscriptionCode,
          email,
          customerCode: subscription.customer?.customer_code || data.customer?.customer_code || null,
          subscriptionCode,
          planCode,
          periodEnd: subscription.next_payment_date || null,
        });
        if (!stored.stored && stored.reason === "account_email_not_unique_or_found") return res.status(503).json({ error: "Matching member account is not available yet." });
        return res.status(200).json({ received: true, subscriptionStored: stored.stored });
      } catch (error) {
        console.error("[Paystack] Dating subscription event failed:", error);
        return res.status(503).json({ error: "Subscription event processing failed; retry later." });
      }
    }
    if (event?.event !== "charge.success") return res.status(200).json({ received: true, ignored: true });
    const reference = typeof data.reference === "string" ? data.reference : (typeof data.transaction?.reference === "string" ? data.transaction.reference : "");
    if (!reference) return res.status(400).json({ error: "Missing transaction reference." });
    try {
      const verifyResponse = await fetch("https://api.paystack.co/transaction/verify/" + encodeURIComponent(reference), {
        headers: { Authorization: "Bearer " + secret, Accept: "application/json" },
        signal: AbortSignal.timeout(10000),
      });
      if (!verifyResponse.ok) throw new Error("Paystack transaction verification failed.");
      const verified = await verifyResponse.json() as { status?: boolean; data?: any };
      const payment = verified.data;
      if (!verified.status || payment?.status !== "success" || payment?.reference !== reference) {
        return res.status(200).json({ received: true, verified: false });
      }
      const email = String(payment.customer?.email || data.customer?.email || "").trim().toLowerCase();
      const amount = Number(payment.amount);
      const currency = String(payment.currency || "");
      const metadata = payment.metadata && typeof payment.metadata === "object" ? payment.metadata : {};
      // One-time Kenyan mobile-money payments do not create a Paystack subscription.
      // Grant access only for a verified KES 190 charge carrying our server-issued metadata.
      if (metadata.purpose === "dating_chat_mobile_money") {
        const metadataUserId = Number(metadata.user_id);
        if (!email || !Number.isSafeInteger(metadataUserId) || metadataUserId <= 0 || amount !== 19000 || currency !== "KES" || payment.channel !== "mobile_money") {
          console.warn("[Paystack] Dating mobile money payment rejected: metadata, channel, amount, or currency mismatch.");
          return res.status(200).json({ received: true, eligible: false });
        }
        const mobileResult = await recordPaystackDatingCharge({
          eventKey: "charge.success:" + reference,
          eventType: "charge.success",
          reference,
          email,
          amount,
          currency,
          customerCode: payment.customer?.customer_code || data.customer?.customer_code || null,
          userId: metadataUserId,
        });
        if (!mobileResult.granted && mobileResult.reason === "account_email_not_unique_or_found") {
          return res.status(503).json({ error: "Matching member account is not available yet." });
        }
        return res.status(200).json({ received: true, granted: mobileResult.granted, reason: mobileResult.reason || null });
      }
      // One-time international card payments use USD 2.00 and do not require a recurring plan.
      if (metadata.purpose === "dating_chat_card_subscription") {
        const cardUserId = Number(metadata.user_id);
        if (!email || !Number.isSafeInteger(cardUserId) || cardUserId <= 0 || amount !== 200 || currency !== "USD" || payment.channel !== "card") {
          console.warn("[Paystack] Dating USD card payment rejected: metadata, channel, amount, or currency mismatch.");
          return res.status(200).json({ received: true, eligible: false });
        }
        const cardResult = await recordPaystackDatingCharge({
          eventKey: "charge.success:" + reference,
          eventType: "charge.success",
          reference,
          email,
          amount,
          currency,
          customerCode: payment.customer?.customer_code || data.customer?.customer_code || null,
          userId: cardUserId,
        });
        if (!cardResult.granted && cardResult.reason === "account_email_not_unique_or_found") {
          return res.status(503).json({ error: "Matching member account is not available yet." });
        }
        return res.status(200).json({ received: true, granted: cardResult.granted, reason: cardResult.reason || null });
      }
      const transactionPlanCode = String(payment.plan?.plan_code || payment.plan?.plan || data.plan?.plan_code || "");
      const metadataUserId = Number(metadata.user_id);
      if (!ENV.paystackDatingPlanCode) return res.status(503).json({ error: "Dating Paystack plan code is not configured." });
      if (metadata.purpose !== "dating_chat_subscription" || !Number.isSafeInteger(metadataUserId) || metadataUserId <= 0 || !email || amount !== 19000 || currency !== "KES" || (transactionPlanCode && transactionPlanCode !== ENV.paystackDatingPlanCode)) {
        console.warn("[Paystack] Dating payment rejected: amount, currency, or customer email did not match.");
        return res.status(200).json({ received: true, eligible: false });
      }
      const subscriptionHint = payment.subscription || data.subscription || {};
      let subscriptionCode = String(subscriptionHint.subscription_code || payment.subscription_code || data.subscription_code || "");
      let savedSubscription: Awaited<ReturnType<typeof findDatingSubscriptionByEmail>> = null;
      if (!subscriptionCode) {
        savedSubscription = await findDatingSubscriptionByEmail(email);
        subscriptionCode = savedSubscription?.subscriptionCode || "";
      }
      if (!subscriptionCode) return res.status(503).json({ error: "Subscription details have not arrived yet; retry later." });
      const subscriptionResponse = await fetch("https://api.paystack.co/subscription/" + encodeURIComponent(subscriptionCode), {
        headers: { Authorization: "Bearer " + secret, Accept: "application/json" },
        signal: AbortSignal.timeout(10000),
      });
      if (!subscriptionResponse.ok) throw new Error("Paystack subscription verification failed.");
      const subscriptionResult = await subscriptionResponse.json() as { status?: boolean; data?: any };
      const subscription = subscriptionResult.data;
      const verifiedPlanCode = String(subscription?.plan?.plan_code || payment.plan?.plan_code || payment.plan?.plan || data.plan?.plan_code || savedSubscription?.planCode || "");
      if (!subscriptionResult.status || !["active", "non-renewing"].includes(String(subscription?.status || "")) || verifiedPlanCode !== ENV.paystackDatingPlanCode) {
        return res.status(200).json({ received: true, eligible: false, reason: "subscription_or_plan_mismatch" });
      }
      const result = await recordPaystackDatingCharge({
        eventKey: "charge.success:" + reference,
        eventType: "charge.success",
        reference,
        email,
        amount,
        currency,
        customerCode: payment.customer?.customer_code || data.customer?.customer_code || savedSubscription?.customerCode || null,
        subscriptionCode,
        planCode: payment.plan?.plan_code || data.plan?.plan_code || null,
        periodEnd: subscription.next_payment_date || null,
        userId: metadataUserId,
      });
      if (!result.granted && result.reason === "account_email_not_unique_or_found") {
        console.warn("[Paystack] Matching Trending Now account not found for payment email.");
        return res.status(503).json({ error: "Matching member account is not available yet." });
      }
      return res.status(200).json({ received: true, granted: result.granted, reason: result.reason || null });
    } catch (error) {
      console.error("[Paystack] Dating webhook processing failed:", error);
      return res.status(503).json({ error: "Webhook processing failed; retry later." });
    }
  });
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/link-preview", async (req, res) => {
    const raw = typeof req.query.url === "string" ? req.query.url : "";
    let target: URL;
    try {
      target = new URL(raw);
      const host = target.hostname.toLowerCase();
      if (!["http:", "https:"].includes(target.protocol) || target.username || target.password ||
          host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" ||
          host === "::1" || host === "0.0.0.0" || host.startsWith("10.") ||
          host.startsWith("192.168.") || host.startsWith("169.254.") ||
          /^172\.(1[6-9]|2\d|3[01])\./.test(host)) throw new Error("Invalid public URL");
    } catch {
      return res.status(400).json({ error: "A valid public HTTP or HTTPS link is required." });
    }

    const host = target.hostname.replace(/^www\./i, "");
    const pathname = target.pathname.toLowerCase();
    const extension = pathname.match(/\.([a-z0-9]+)$/)?.[1] || "";
    const imageExtensions = new Set(["jpg", "jpeg", "png", "webp", "gif", "avif", "bmp"]);
    const videoExtensions = new Set(["mp4", "webm", "mov", "m4v", "ogv"]);
    const publisher = host;
    const base = { url: target.toString(), publisher };

    if (imageExtensions.has(extension)) {
      return res.set("Cache-Control", "public, max-age=3600").json({
        ...base, title: decodeURIComponent(pathname.split("/").pop() || "Shared image"),
        description: "Image shared on Trending Now.", image: target.toString(), video: "", kind: "image",
      });
    }
    if (videoExtensions.has(extension)) {
      return res.set("Cache-Control", "public, max-age=3600").json({
        ...base, title: decodeURIComponent(pathname.split("/").pop() || "Shared video"),
        description: "Video shared on Trending Now.", image: "", video: target.toString(), kind: "video",
      });
    }

    const youtubeId = host === "youtu.be"
      ? target.pathname.split("/").filter(Boolean)[0]
      : host.endsWith("youtube.com")
        ? target.searchParams.get("v") || target.pathname.match(/\/(?:shorts|embed)\/([^/?]+)/)?.[1]
        : "";
    if (youtubeId && /^[A-Za-z0-9_-]{6,20}$/.test(youtubeId)) {
      return res.set("Cache-Control", "public, max-age=1800").json({
        ...base, title: "YouTube video", description: "Watch this video on YouTube.",
        image: `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`, video: "", kind: "link",
      });
    }

    let metadata: { title?: string; description?: string; image?: string; video?: string; publisher?: string } = {};
    try {
      const endpoint = new URL("https://api.microlink.io/");
      endpoint.searchParams.set("url", target.toString());
      endpoint.searchParams.set("palette", "false");
      const response = await fetch(endpoint, { signal: AbortSignal.timeout(8000), headers: { Accept: "application/json" } });
      if (response.ok) {
        const result = await response.json() as { status?: string; data?: { title?: unknown; description?: unknown; image?: { url?: unknown }; video?: { url?: unknown }; publisher?: unknown; logo?: { url?: unknown } } };
        if (result.status === "success" && result.data) {
          const data = result.data;
          metadata = {
            title: typeof data.title === "string" ? data.title : "",
            description: typeof data.description === "string" ? data.description : "",
            image: typeof data.image?.url === "string" ? data.image.url : typeof data.logo?.url === "string" ? data.logo.url : "",
            video: typeof data.video?.url === "string" && /\.(?:mp4|webm|mov)(?:[?#]|$)/i.test(data.video.url) ? data.video.url : "",
            publisher: typeof data.publisher === "string" ? data.publisher : host,
          };
        }
      }
    } catch { /* Try the independent metadata fallback below. */ }

    if (!metadata.title && !metadata.image) {
      try {
        const endpoint = new URL("https://api.linkmetadata.com/v1/metadata");
        endpoint.searchParams.set("url", target.toString());
        endpoint.searchParams.set("prefer", "og");
        const response = await fetch(endpoint, { signal: AbortSignal.timeout(6500), headers: { Accept: "application/json" } });
        if (response.ok) {
          const data = await response.json() as { title?: unknown; description?: unknown; image?: unknown; site_name?: unknown; video?: unknown };
          metadata = {
            title: typeof data.title === "string" ? data.title : "",
            description: typeof data.description === "string" ? data.description : "",
            image: typeof data.image === "string" ? data.image : "",
            video: typeof data.video === "string" && /\.(?:mp4|webm|mov)(?:[?#]|$)/i.test(data.video) ? data.video : "",
            publisher: typeof data.site_name === "string" ? data.site_name : host,
          };
        }
      } catch { /* A useful domain card is still returned below. */ }
    }

    if (host === "trendingporn.top" || host === "www.trendingporn.top") {
      metadata.title ||= target.searchParams.get("view") === "premium-videos" ? "Premium videos" : "Trending Porn";
      metadata.description ||= target.searchParams.get("view") === "premium-videos"
        ? "Open this premium video on Trending Porn."
        : "Explore Trending Porn.";
      metadata.publisher = "Trending Porn";
    }
    const title = (metadata.title || publisher).slice(0, 300);
    const description = (metadata.description || "").slice(0, 600);
    return res.set("Cache-Control", "public, max-age=900, stale-while-revalidate=3600").json({
      ...base, title, description, image: metadata.image || "", video: metadata.video || "",
      publisher: metadata.publisher || publisher, kind: "link",
    });
  });
  app.get("/api/auth/google/config", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ clientId: process.env.GOOGLE_CLIENT_ID ?? "" });
  });
  app.get("/api/auth/captcha/config", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ siteKey: process.env.TURNSTILE_SITE_KEY ?? "" });
  });
  app.get("/api/auth/google", (req, res) => {
    const base = ENV.supabaseUrl.replace(/\/$/, "");
    const key = ENV.supabasePublishableKey;
    if (!base || !key) return res.status(503).send("Google sign-in is not configured.");
    const authorize = new URL(`${base}/auth/v1/authorize`);
    authorize.searchParams.set("provider", "google");
    const forwardedProtocol = req.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const protocol = forwardedProtocol || req.protocol;
    authorize.searchParams.set("redirect_to", `${protocol}://${req.get("host")}`);
    authorize.searchParams.set("apikey", key);
    res.redirect(302, authorize.toString());
  });
  app.get("/api/platform/config.js", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript());
  });
  registerOAuthRoutes(app);
  // First-party URL for public community media. The bucket remains the source of truth.
  app.get("/chat-media/*", async (req, res) => {
    const raw = String((req.params as Record<string, string>)[0] || "");
    let key = raw;
    try { key = decodeURIComponent(raw); } catch { return res.status(400).end("Invalid media path"); }
    if (!key || key.startsWith("private/") || key.includes("..") || key.includes("\\") || key.includes("\0")) return res.status(404).end();
    const encoded = key.split("/").map(encodeURIComponent).join("/");
    try {
      let upstream: Response;
      if (ENV.forgeApiUrl && ENV.forgeApiKey) {
        const presign = new URL("v1/storage/presign/get", ENV.forgeApiUrl.replace(/\/+$/, "") + "/");
        presign.searchParams.set("path", key.startsWith("public/") ? key : "public/" + key);
        const signed = await fetch(presign, { headers: { Authorization: `Bearer ${ENV.forgeApiKey}` } });
        if (!signed.ok) return res.status(404).end();
        const data = await signed.json() as { url?: string };
        if (!data.url) return res.status(502).end();
        upstream = await fetch(data.url, { headers: req.headers.range ? { Range: req.headers.range } : {} });
      } else {
        const base = ENV.supabaseUrl.replace(/\/+$/, "");
        const secret = ENV.supabaseSecretKey || ENV.supabaseServiceRoleKey;
        if (!base || !secret) return res.status(503).end("Media storage unavailable");
        upstream = await fetch(`${base}/storage/v1/object/public/chat-media/${encoded}`, {
          headers: { apikey: secret, ...(req.headers.range ? { Range: req.headers.range } : {}) },
        });
      }
      if (!upstream.ok || !upstream.body) return res.status(upstream.status === 404 ? 404 : upstream.status === 416 ? 416 : 502).end();
      res.status(upstream.status);
      for (const header of ["content-type", "content-length", "content-range", "last-modified", "etag", "accept-ranges"]) {
        const value = upstream.headers.get(header);
        if (value) res.setHeader(header, value);
      }
      res.setHeader("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
      const reader = upstream.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!res.write(Buffer.from(value))) await new Promise<void>(resolve => res.once("drain", resolve));
        }
        res.end();
      } catch (error) {
        reader.cancel().catch(() => {});
        if (!res.headersSent) res.status(502);
        res.end();
      }
    } catch {
      if (!res.headersSent) res.status(502);
      res.end("Media delivery failed");
    }
  });
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  server.on("error", error => { console.error("Server failed:", error.message); process.exit(1); });
  server.listen(port, "0.0.0.0", () => console.log(`Server listening on port ${port}`));
}

startServer().catch(error => { console.error(error); process.exit(1); });

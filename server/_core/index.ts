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

async function startServer() {
  const app = express();
  const server = createServer(app);
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/link-preview", async (req, res) => {
    const raw = typeof req.query.url === "string" ? req.query.url : "";
    let target: URL;
    try {
      target = new URL(raw);
      if (!["http:", "https:"].includes(target.protocol) || target.username || target.password) throw new Error("Invalid URL");
    } catch {
      return res.status(400).json({ error: "A valid public HTTP or HTTPS link is required." });
    }
    try {
      const endpoint = new URL("https://api.microlink.io/");
      endpoint.searchParams.set("url", target.toString());
      endpoint.searchParams.set("palette", "false");
      const response = await fetch(endpoint, { signal: AbortSignal.timeout(9000), headers: { Accept: "application/json" } });
      if (!response.ok) return res.status(502).json({ error: "Preview provider unavailable." });
      const result = await response.json() as { status?: string; data?: { title?: unknown; description?: unknown; image?: { url?: unknown }; publisher?: unknown } };
      if (result.status !== "success" || !result.data) return res.status(404).json({ error: "No preview available for this link." });
      const data = result.data;
      res.set("Cache-Control", "public, max-age=900, stale-while-revalidate=3600").json({
        title: typeof data.title === "string" ? data.title.slice(0, 300) : "",
        description: typeof data.description === "string" ? data.description.slice(0, 600) : "",
        image: typeof data.image?.url === "string" ? data.image.url : "",
        publisher: typeof data.publisher === "string" ? data.publisher.slice(0, 120) : target.hostname,
        url: target.toString(),
      });
    } catch {
      res.status(502).json({ error: "Could not load this link preview." });
    }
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

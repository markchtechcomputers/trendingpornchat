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
    authorize.searchParams.set("redirect_to", `${req.protocol}://${req.get("host")}`);
    authorize.searchParams.set("apikey", key);
    res.redirect(302, authorize.toString());
  });
  app.get("/api/platform/config.js", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript());
  });
  registerOAuthRoutes(app);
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

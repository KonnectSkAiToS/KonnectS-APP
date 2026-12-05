/**
 * Cloud Run entry point for the KonnectS API.
 *
 * Firebase Hosting only serves static files, so the Express API in server.ts runs on Cloud Run and Hosting
 * forwards /api/** to it (see the rewrite in firebase.json). server.ts is left untouched: it listens on
 * 127.0.0.1:3000 inside the container, and this gateway is the only thing reachable from outside.
 *
 * The gateway adds what server.ts does not have:
 *   - a valid Firebase ID token on every /api request (guests are anonymous Firebase users, so they have one),
 *   - per-IP, per-user and image-generation rate limits,
 *   - a request size cap, and no access to the codebase-PDF download route.
 */
import express, { type Request, type Response } from "express";
import http from "http";
import net from "net";
import path from "path";
import { spawn } from "child_process";
import { requireAuth, rateLimit, securityHeaders } from "./security";

const PORT = Number(process.env.PORT) || 8080;
const UPSTREAM_PORT = 3000; // hard-coded in server.ts
const MAX_BODY_BYTES = 10 * 1024 * 1024; // matches express.json({ limit: '10mb' }) in server.ts
const UPSTREAM_TIMEOUT_MS = 55_000; // Firebase Hosting gives up on a rewrite after 60 s

let shuttingDown = false;

function startUpstream() {
  const child = spawn(process.execPath, [path.join(__dirname, "server.cjs")], {
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "production" },
  });
  child.on("exit", (code) => {
    if (shuttingDown) process.exit(0);
    console.error(`[gateway] API server exited with code ${code}; shutting down.`);
    process.exit(code ?? 1);
  });
  return child;
}

function waitForPort(port: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.connect(port, "127.0.0.1");
      socket.once("connect", () => {
        socket.destroy();
        resolve();
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() > deadline) reject(new Error(`API server did not start on port ${port}`));
        else setTimeout(attempt, 250);
      });
    };
    attempt();
  });
}

export function proxyToUpstream(req: Request, res: Response) {
  const declared = Number(req.headers["content-length"] || 0);
  if (declared > MAX_BODY_BYTES) {
    res.status(413).json({ error: "Request too large" });
    return;
  }

  const headers = { ...req.headers, host: `127.0.0.1:${UPSTREAM_PORT}` };
  delete headers.authorization; // already verified here; the upstream never needs the token

  const upstream = http.request(
    { host: "127.0.0.1", port: UPSTREAM_PORT, method: req.method, path: req.originalUrl, headers },
    (upstreamRes) => {
      res.status(upstreamRes.statusCode || 502);
      for (const [name, value] of Object.entries(upstreamRes.headers)) {
        if (value === undefined || name === "transfer-encoding" || name === "connection") continue;
        res.setHeader(name, value);
      }
      res.setHeader("Cache-Control", "no-store");
      upstreamRes.pipe(res);
    }
  );

  upstream.setTimeout(UPSTREAM_TIMEOUT_MS, () => upstream.destroy(new Error("upstream timeout")));
  upstream.on("error", (err) => {
    console.warn("[gateway] upstream error:", err.message);
    if (!res.headersSent) res.status(502).json({ error: "API temporarily unavailable" });
    else res.end();
  });

  // Enforce the size cap for chunked bodies that did not declare a length.
  let received = 0;
  req.on("data", (chunk: Buffer) => {
    received += chunk.length;
    if (received > MAX_BODY_BYTES) {
      upstream.destroy();
      if (!res.headersSent) res.status(413).json({ error: "Request too large" });
      req.destroy();
    }
  });
  req.pipe(upstream);
}

export function createGateway() {
  const app = express();
  // Behind Hosting + Cloud Run the real client IP is in X-Forwarded-For.
  app.set("trust proxy", true);
  app.disable("x-powered-by");
  app.use(securityHeaders);

  app.get("/healthz", (_req, res) => {
    res.status(200).send("ok");
  });

  // The codebase PDF is a developer download and must never be served from the public API.
  app.all("/api/download-codebase-pdf", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  app.use("/api", rateLimit({ name: "ip", windowMs: 60_000, max: 240 }));
  app.use("/api", requireAuth);
  app.use("/api", rateLimit({ name: "user", windowMs: 60_000, max: 60 }));
  app.use("/api/gemini/generate-image", rateLimit({ name: "image", windowMs: 60_000, max: 8 }));
  app.use("/api", proxyToUpstream);

  app.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
  });
  return app;
}

async function main() {
  const child = startUpstream();
  await waitForPort(UPSTREAM_PORT, 30_000);
  const server = createGateway().listen(PORT, "0.0.0.0", () => {
    console.log(`[gateway] listening on :${PORT}, proxying /api to 127.0.0.1:${UPSTREAM_PORT}`);
  });
  const shutdown = () => {
    shuttingDown = true;
    server.close();
    child.kill("SIGTERM");
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

if (require.main === module) {
  main().catch((err) => {
    console.error("[gateway] failed to start:", err);
    process.exit(1);
  });
}

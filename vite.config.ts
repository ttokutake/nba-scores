import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { build, defineConfig, type ViteDevServer } from "vite";

async function devWorker(server: ViteDevServer) {
  // Bundle just the API entry in memory. Vite serves the UI and handles HMR.
  const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
  const bundle = await build({
    configFile: false,
    envDir: false,
    logLevel: "error",
    build: { ssr: "server/worker.ts", write: false, target: "esnext" },
  });
  if (!("output" in bundle)) throw new Error("Expected one Worker bundle");
  const [entry] = bundle.output;
  // Apply the usual Vite config restart to changes in the Worker graph.
  server.config.configFileDependencies.push(
    resolve("wrangler.jsonc"),
    ...Object.keys(entry.modules),
  );

  const require = createRequire(import.meta.url);
  const { Miniflare, convertV4MiniflareOptions } = createRequire(
    require.resolve("wrangler/package.json"),
  )("miniflare");
  const key = process.env.SPORTAPI_KEY;
  const options = convertV4MiniflareOptions({
    host: "127.0.0.1",
    cf: false,
    logRequests: false,
    resourcePersistencePath: ".wrangler/vite",
    workers: [
      {
        name: config.name,
        compatibilityDate: config.compatibility_date,
        modules: [
          { type: "ESModule", path: entry.fileName, contents: entry.code },
        ],
        durableObjects: { SCORES: { className: "Scores", useSQLite: true } },
        bindings: key ? { SPORTAPI_KEY: "local" } : {},
        // Node handles the Cloud HTTPS proxy, trusted roots and the actual key.
        outboundService(req: Request) {
          const headers = new Headers({ "Accept-Encoding": "identity" });
          const agent = req.headers.get("User-Agent");
          if (agent) headers.set("User-Agent", agent);
          if (
            key &&
            req.headers.has("X-Api-Key") &&
            req.url.startsWith("https://sportapi.ai/api/basketball/")
          )
            headers.set("X-Api-Key", key);
          return fetch(req.url, {
            headers,
            redirect: "manual",
            // Miniflare does not always propagate cancellation to Node.
            signal: AbortSignal.any([req.signal, AbortSignal.timeout(10_000)]),
          });
        },
      },
    ],
  });
  let runtime: InstanceType<typeof Miniflare> | undefined;
  server.httpServer?.once("close", () => runtime?.dispose());
  return (path: string, name?: string | string[]): Promise<Response> => {
    runtime ??= new Miniflare(options);
    return runtime.dispatchFetch(
      `https://nba-scores.tadatoshi-tokutake.workers.dev${path}`,
      { headers: name ? { "X-Player-Name-Hash": String(name) } : {} },
    );
  };
}

export default defineConfig({
  envDir: false,
  build: { manifest: true },
  server: {
    fs: {
      deny: [
        ".env",
        ".env.*",
        "**/.dev.vars*",
        "**/server/**",
        "**/tests/**",
        "**/e2e/**",
        "**/bundle/**",
        "**/.worker/**",
        "**/.wrangler/**",
        "**/*.{crt,pem}",
        "**/.git/**",
      ],
    },
    cors: false,
  },
  plugins: [
    react(),
    {
      name: "nba-api",
      async configureServer(server) {
        if (!server.httpServer) return;
        const dispatch = await devWorker(server);
        server.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith("/api/")) return next();
          if (
            req.headers["sec-fetch-site"] !== "same-origin" &&
            req.headers["sec-fetch-site"] !== undefined
          ) {
            res.writeHead(403).end();
            return;
          }
          if (req.method !== "GET") {
            res.writeHead(405).end();
            return;
          }
          try {
            const response = await dispatch(
              req.url,
              req.headers["x-player-name-hash"],
            );
            const body = await response.text();
            res.writeHead(
              response.status,
              Object.fromEntries(response.headers),
            );
            res.end(body);
          } catch {
            server.config.logger.error("Local API worker unavailable");
            res
              .writeHead(503, {
                "Cache-Control": "private, no-store",
                "Content-Type": "application/json",
              })
              .end(JSON.stringify({ error: "unavailable" }));
          }
        });
      },
    },
  ],
});

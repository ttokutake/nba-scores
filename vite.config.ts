import { defineConfig } from "vite";
import { memoryGateway } from "./server/api.ts";

// Only this Node middleware receives the server-side variable.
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
        "**/*.{crt,pem}",
        "**/.git/**",
      ],
    },
    cors: false,
  },
  plugins: [
    {
      name: "nba-api",
      configureServer(server) {
        const gateway = memoryGateway();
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
          const response = await gateway.handle(
            new Request(`http://localhost${req.url}`, {
              headers: req.headers["x-player-name-hash"]
                ? {
                    "X-Player-Name-Hash": String(
                      req.headers["x-player-name-hash"],
                    ),
                  }
                : {},
            }),
            process.env.SPORTAPI_KEY,
          );
          res.writeHead(response.status, Object.fromEntries(response.headers));
          res.end(await response.text());
        });
      },
    },
  ],
});

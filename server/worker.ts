import { Gateway } from "./api.ts";
import type { AccessStore } from "./eligibility.ts";
import { TwoWay, type TwoWayStore } from "./two-way.ts";

type Env = {
  SPORTAPI_KEY?: string;
  SCORES: {
    idFromName(name: string): unknown;
    get(id: unknown): { fetch(req: Request): Promise<Response> };
  };
};
export class Scores {
  private gateway: Gateway;
  private key?: string;
  constructor(
    state: {
      storage: ConstructorParameters<typeof Gateway>[0] &
        TwoWayStore &
        AccessStore;
      waitUntil?: (task: Promise<void>) => void;
    },
    env: Env,
  ) {
    const twoWay = new TwoWay(
      state.storage,
      fetch,
      state.waitUntil?.bind(state),
    );
    this.gateway = new Gateway(state.storage, fetch, twoWay, state.storage);
    this.key = env.SPORTAPI_KEY;
  }
  fetch(req: Request) {
    return this.gateway.handle(req, this.key);
  }
}
type Assets = Record<string, [string, string]>;
export default {
  async fetch(req: Request, env: Env, assets: Assets) {
    const url = new URL(req.url);
    const headers = {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    };
    if (
      url.origin !== "https://nba-scores.tadatoshi-tokutake.workers.dev" ||
      (url.pathname.startsWith("/api/") &&
        req.headers.get("Sec-Fetch-Site") === "cross-site")
    ) {
      return new Response(null, { status: 403, headers });
    }
    if (url.pathname.startsWith("/api/")) {
      try {
        const stub = env.SCORES.get(env.SCORES.idFromName("nba"));
        const headers = new Headers();
        const name = req.headers.get("X-Player-Name-Hash");
        if (name !== null) headers.set("X-Player-Name-Hash", name);
        return await stub.fetch(
          new Request(url, { method: req.method, headers }),
        );
      } catch {
        return Response.json(
          { error: "unavailable" },
          { status: 503, headers },
        );
      }
    }
    if (!["GET", "HEAD"].includes(req.method))
      return new Response(null, { status: 405, headers });
    const file = assets[url.pathname === "/" ? "/index.html" : url.pathname];
    if (!file || url.search)
      return new Response(null, { status: 404, headers });
    if (/^\/assets\/career-\d-[\w-]+\.js$/.test(url.pathname))
      headers["Cache-Control"] = "private, max-age=86400, immutable";
    return new Response(req.method === "HEAD" ? null : file[1], {
      headers: {
        ...headers,
        "Content-Type": `${file[0]}; charset=utf-8`,
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'self'; connect-src 'self' https://www.wikidata.org/w/api.php https://commons.wikimedia.org/w/api.php; img-src 'self' https://thumb.wikimedia.org/wikipedia/commons/thumb/ https://upload.wikimedia.org/wikipedia/commons/thumb/ https://sportapi.ai/api/basketball/teams/; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
      },
    });
  },
};

import { japan, shift } from "../src/model.ts";
import { games, players, standings } from "./adapter.ts";

function route(path: string) {
  if (path === "/api/standings")
    return { path: "standings/nba", parse: standings, ttl: 1800 };
  const date = path.match(/^\/api\/games\/(20\d\d-\d\d-\d\d)$/)?.[1];
  if (date && Number.isFinite(Date.parse(date)) && shift(date, 0) === date) {
    const today = japan().slice(0, 10);
    return {
      path: `games/date/${date}?tz=Asia/Tokyo&league=nba`,
      parse: (data: unknown) => games(data, date),
      ttl: date === today ? 60 : date === shift(today, -1) ? 300 : 900,
    };
  }
  const game = path.match(/^\/api\/games\/([1-9]\d{0,9})\/players$/)?.[1];
  if (game)
    return {
      path: `games/${game}/players`,
      parse: (data: unknown) => players(data, Number(game)),
      ttl: 120,
    };
}
type Budget = { date: string; day: number; month: number; until: number };
type Storage = {
  get: (key: string) => Promise<Budget | undefined>;
  put: (key: string, b: Budget) => Promise<void>;
};
type Result = { status: number; body: unknown; retry?: number };
const error = (status: number, code: string, retry?: number): Result => ({
  status,
  body: { error: code },
  retry,
});
export function reply(result: Result) {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (result.retry) headers.set("Retry-After", String(result.retry));
  return Response.json(result.body, { status: result.status, headers });
}

// One Durable Object per account. Store only quota metadata across restarts.
export class Gateway {
  private storage: Storage;
  private upstream: typeof fetch;
  private pending = new Map<string, Promise<Result>>();
  private cache = new Map<string, { expires: number; result: Result }>();
  private lock = Promise.resolve();
  constructor(storage: Storage, upstream: typeof fetch = fetch) {
    this.storage = storage;
    this.upstream = upstream.bind(globalThis);
  }
  private update(pause = 0) {
    const task = this.lock.then(async () => {
      const now = Date.now(),
        date = new Date(now).toISOString().slice(0, 10);
      const old = await this.storage.get("quota");
      const budget = {
        date,
        day: old?.date === date ? old.day : 0,
        month: old?.date.slice(0, 7) === date.slice(0, 7) ? old.month : 0,
        until: old?.until ?? 0,
      };
      if (pause) budget.until = Math.max(budget.until, now + pause * 1000);
      else {
        if (budget.until > now) return Math.ceil((budget.until - now) / 1000);
        if (budget.month >= 6800 || budget.day >= 950) {
          const reset = new Date(date);
          if (budget.month >= 6800)
            reset.setUTCMonth(reset.getUTCMonth() + 1, 1);
          else reset.setUTCDate(reset.getUTCDate() + 1);
          return Math.ceil((reset.getTime() - now) / 1000);
        }
        budget.day++;
        budget.month++;
      }
      await this.storage.put("quota", budget);
      return 0;
    });
    this.lock = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  private async load(
    target: NonNullable<ReturnType<typeof route>>,
    key: string,
  ): Promise<Result> {
    const retry = await this.update();
    if (retry) return error(429, "limit", retry);
    const response = await this.upstream(
      `https://sportapi.ai/api/basketball/${target.path}`,
      {
        headers: { "X-Api-Key": key },
        redirect: "manual",
        signal: AbortSignal.timeout(10000),
      },
    );
    if (response.status === 429) {
      const seconds = Math.max(
        1,
        Math.ceil(Number(response.headers.get("Retry-After")) || 60),
      );
      await this.update(seconds);
      return error(429, "limit", seconds);
    }
    if (!response.ok)
      return error(502, response.status === 401 ? "auth" : "upstream");
    const body = target.parse(await response.json());
    const result = { status: 200, body: { data: body, fetchedAt: japan() } };
    const policy = response.headers.get("Cache-Control") ?? "";
    const max = policy.match(/max-age=(\d+)/i)?.[1];
    const ttl = Math.min(target.ttl, Number(max ?? target.ttl));
    if (ttl > 0 && !/no-store|no-cache|private/i.test(policy)) {
      if (this.cache.size >= 64)
        this.cache.delete(this.cache.keys().next().value ?? "");
      this.cache.set(target.path, { expires: Date.now() + ttl * 1000, result });
    }
    return result;
  }
  async handle(req: Request, key?: string) {
    const url = new URL(req.url);
    if (req.method !== "GET") return reply(error(405, "method"));
    const target = !url.search && route(url.pathname);
    if (!target) return reply(error(404, "route"));
    if (!key) return reply(error(503, "unconfigured"));
    const hit = this.cache.get(target.path);
    if (hit && hit.expires > Date.now()) return reply(hit.result);
    let work = this.pending.get(target.path);
    if (!work) {
      work = this.load(target, key)
        .catch(() => error(502, "upstream"))
        .finally(() => this.pending.delete(target.path));
      this.pending.set(target.path, work);
    }
    return reply(await work);
  }
}
export function memoryGateway(upstream?: typeof fetch) {
  let budget: Budget | undefined;
  return new Gateway(
    {
      get: async () => budget,
      put: async (_, b) => {
        budget = b;
      },
    },
    upstream,
  );
}

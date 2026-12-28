import { nameDigest } from "../src/identity.ts";
import {
  codes,
  dateRange,
  japan,
  type Players,
  type Profile,
  sides,
  validDay,
} from "../src/model.ts";
import {
  completeBox,
  games,
  players,
  profile,
  roster,
  standings,
  teamIds,
} from "./adapter.ts";
import { type AccessStore, PlayerAccess } from "./eligibility.ts";
import { Portraits } from "./portraits.ts";
import type { TwoWay } from "./two-way.ts";

type Fixture = {
  date: string;
  home: number;
  away: number;
  finalUpdate: number | null;
  scores: { home: number | null; away: number | null };
};

// SportAPI reports the last game update, not the time of the final buzzer.
function playerTtl(fixture: Fixture, box: Players, raw: unknown) {
  if (!fixture.finalUpdate) return 900;
  const age = Date.now() - fixture.finalUpdate;
  if (age < 3 * 3600_000) return 900;
  if (!completeBox(raw, box, fixture.finalUpdate, fixture.scores)) return 900;
  return age < 24 * 3600_000 ? 3600 : 86400;
}
function route(path: string, eligible: Map<number, Fixture>) {
  if (path === "/api/standings")
    return { path: "standings/nba", parse: standings, ttl: 3600, extra: false };
  const date = path.match(/^\/api\/games\/(20\d\d-\d\d-\d\d)$/)?.[1];
  if (date && validDay(date)) {
    const today = japan().slice(0, 10);
    return {
      path: `games/date/${date}?tz=Asia/Tokyo&league=nba`,
      parse: (data: unknown) => games(data, date),
      ttl: date === today ? 900 : 1800,
      date,
      extra: date !== today,
    };
  }
  const player = path.match(/^\/api\/players\/([1-9]\d{0,9})$/)?.[1];
  if (player) {
    const playerId = Number(player);
    return {
      path: `players/${player}?stage=all`,
      parse: (data: unknown) => profile(data, playerId),
      playerId,
      ttl: 3600,
      extra: true,
    };
  }
  const match = path.match(
    /^\/api\/games\/([1-9]\d{0,9})\/roster\/(home|away)$/,
  );
  if (match) {
    const game = Number(match[1]);
    const fixture = eligible.get(game);
    if (!fixture) return;
    const team = match[2] === "home" ? fixture.home : fixture.away;
    return {
      path: `teams/${team}/roster`,
      parse: (data: unknown) => roster(data, team),
      ttl: 86400,
      game,
      extra: true,
      roster: team,
    };
  }
  const game = path.match(/^\/api\/games\/([1-9]\d{0,9})\/players$/)?.[1];
  if (game) {
    const fixture = eligible.get(Number(game));
    return {
      fixture,
      cacheKey: fixture?.finalUpdate
        ? `players/${game}/${fixture.finalUpdate}/${fixture.scores.home}/${fixture.scores.away}`
        : undefined,
      path: `games/${game}/players`,
      parse: (data: unknown) => players(data, Number(game)),
      ttl: 900,
      game: Number(game),
      extra: true,
    };
  }
}
export type Budget = {
  date: string;
  day: number;
  month: number;
  until: number;
  extra?: number;
  rosters?: number;
};
const dailyLimit = 950,
  monthlyLimit = 6800,
  extraLimit = 80,
  rosterLimit = 30;
type Storage = {
  get: (key: string) => Promise<Budget | undefined>;
  put: (key: string, b: Budget) => Promise<void>;
};
type Result = {
  status: number;
  body: unknown;
  retry?: number;
  reuseUntil?: number;
  twoWayStatus?: () => string;
};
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
  if (result.twoWayStatus)
    headers.set("X-Two-Way-Status", result.twoWayStatus());
  if (result.reuseUntil)
    headers.set(
      "X-Reuse-Seconds",
      String(Math.max(0, Math.floor((result.reuseUntil - Date.now()) / 1000))),
    );
  if (result.retry) headers.set("Retry-After", String(result.retry));
  return Response.json(result.body, { status: result.status, headers });
}

// One Durable Object for all visitors. Never persist SportAPI payloads.
export class Gateway {
  private storage: Storage;
  private upstream: typeof fetch;
  private pending = new Map<string, Promise<Result>>();
  private cache = new Map<string, { expires: number; result: Result }>();
  // Only validated NBA fixtures can authorize a player lookup. Never store the feed on disk.
  private eligible = new Map<number, Fixture>();
  private access: PlayerAccess;
  private portraits = new Portraits();
  private lock = Promise.resolve();
  private twoWay?: TwoWay;
  constructor(
    storage: Storage,
    upstream: typeof fetch = fetch,
    twoWay?: TwoWay,
    accessStore?: AccessStore,
  ) {
    this.access = new PlayerAccess(accessStore);
    this.twoWay = twoWay;
    this.storage = storage;
    this.upstream = upstream.bind(globalThis);
  }
  private update(target: NonNullable<ReturnType<typeof route>>, pause = 0) {
    const task = this.lock.then(async () => {
      const clock = new Date();
      const now = clock.getTime();
      const date = clock.toISOString().slice(0, 10);
      const old = await this.storage.get("quota");
      const budget = {
        date,
        day: old?.date === date ? old.day : 0,
        rosters: old?.date === date ? (old.rosters ?? 0) : 0,
        extra: old?.date === date ? (old.extra ?? 0) : 0,
        month: old?.date.slice(0, 7) === date.slice(0, 7) ? old.month : 0,
        until: old?.until ?? 0,
      };
      if (pause) budget.until = Math.max(budget.until, now + pause * 1000);
      else {
        if (budget.until > now) return Math.ceil((budget.until - now) / 1000);
        // Divide the balance at UTC midnight over the remaining calendar days.
        const start = Date.parse(date);
        const nextMonth = Date.UTC(
          clock.getUTCFullYear(),
          clock.getUTCMonth() + 1,
          1,
        );
        const days = (nextMonth - start) / 86400000;
        const allowance = Math.floor(
          (monthlyLimit - budget.month + budget.day) / days,
        );
        if (
          budget.month >= monthlyLimit ||
          budget.day >= Math.min(dailyLimit, allowance) ||
          (target.extra && budget.extra >= extraLimit) ||
          (target.roster && budget.rosters >= rosterLimit)
        ) {
          const reset =
            budget.month >= monthlyLimit ? nextMonth : start + 86400000;
          return Math.ceil((reset - now) / 1000);
        }
        if (target.extra) budget.extra++;
        if (target.roster) budget.rosters++;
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
    const retry = await this.update(target);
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
      await this.update(target, seconds);
      return error(429, "limit", seconds);
    }
    if (!response.ok)
      return error(502, response.status === 401 ? "auth" : "upstream");
    const raw: unknown = await response.json();
    const body = target.parse(raw);
    let data: unknown = body;
    let twoWayStatus: Result["twoWayStatus"];
    const source = this.twoWay;
    if (source && target.roster && "members" in body) {
      const code = codes.find((c) => teamIds[c] === target.roster);
      if (code) {
        const labels = await source
          .forRoster(raw, code, target.roster)
          .catch(() => undefined);
        twoWayStatus = () => {
          const status = source.status();
          if (status !== "ready") return status;
          if (!labels) return "invalid-roster";
          return labels() ? "matched" : "unmatched";
        };
        if (labels)
          data = {
            ...body,
            get twoWay() {
              return labels();
            },
          };
      }
    }
    let limit = target.ttl;
    if (target.fixture && "home" in body)
      limit = playerTtl(target.fixture, body, raw);
    if (target.date && Array.isArray(body)) {
      const { min, max } = dateRange();
      for (const [id, { date: day }] of this.eligible) {
        if (day === target.date || day < min || day > max)
          this.eligible.delete(id);
      }
      for (const g of body)
        if (g.box)
          this.eligible.set(g.id, {
            date: target.date,
            finalUpdate: g.finalUpdate,
            scores: { home: g.home.score, away: g.away.score },
            home: teamIds[g.home.code],
            away: teamIds[g.away.code],
          });
      data = body.map(({ finalUpdate: _, ...game }) => game);
    }
    const result: Result = {
      status: 200,
      body: { data, fetchedAt: japan() },
      twoWayStatus,
    };
    const policy = response.headers.get("Cache-Control") ?? "";
    const max = policy.match(/\bmax-age\s*=\s*"?(\d+)/i)?.[1];
    const shared = policy.match(/\bs-maxage\s*=\s*"?(\d+)/i)?.[1];
    const age = Number(response.headers.get("Age"));
    const expires = response.headers.get("Expires");
    const ttl = (cap: number) =>
      Math.min(
        Math.min(cap, Number(max ?? cap), Number(shared ?? cap)) -
          Math.max(0, age),
        expires ? (Date.parse(expires) - Date.now()) / 1000 : cap,
      );
    const storable = !/no-store|no-cache|private/i.test(policy);
    if (target.game) {
      const rows =
        "members" in body
          ? body.members
          : "home" in body
            ? [...body.home, ...body.away]
            : [];
      await this.access.record(
        rows,
        storable ? Math.floor(ttl(86400) * 1000) : 0,
      );
    }
    const seconds = ttl(limit);
    if (seconds > 0 && storable) {
      if (target.game || target.playerId)
        result.reuseUntil = Date.now() + seconds * 1000;
      this.remember(target.cacheKey ?? target.path, result, seconds);
    }
    return result;
  }
  private remember(path: string, result: Result, ttl: number) {
    this.cache.delete(path);
    if (this.cache.size >= 64) {
      for (const [key, item] of this.cache)
        if (item.expires <= Date.now()) this.cache.delete(key);
      if (this.cache.size >= 64)
        this.cache.delete(this.cache.keys().next().value ?? "");
    }
    this.cache.set(path, { expires: Date.now() + ttl * 1000, result });
  }
  async handle(req: Request, key?: string) {
    const url = new URL(req.url);
    if (req.method !== "GET") return reply(error(405, "method"));
    const media = /^\/api\/players\/[1-9]\d{0,9}\/media$/.test(url.pathname);
    const detail = url.pathname.match(
      /^\/api\/games\/([1-9]\d{0,9})\/detail(?:\/(home|away))?$/,
    );
    const target =
      !url.search &&
      route(
        detail
          ? `/api/games/${detail[1]}/players`
          : media
            ? url.pathname.slice(0, -6)
            : url.pathname,
        this.eligible,
      );
    if (!target) return reply(error(404, "route"));
    if (!key) return reply(error(503, "unconfigured"));
    const name = req.headers.get("X-Player-Name-Hash");
    if (target.playerId && !(await this.access.allows(target.playerId, name)))
      return reply(error(404, "player"));
    const id = target.game;
    if (id && !validDay(this.eligible.get(id)?.date ?? ""))
      return reply(error(404, "game"));
    if (target.date || target.game) this.twoWay?.startRefresh();
    if (media) {
      const hit = this.cache.get(target.path);
      if (
        !name ||
        !hit ||
        hit.expires <= Date.now() ||
        hit.result.status !== 200
      )
        return reply(error(404, "media-miss"));
      const { data: profile } = hit.result.body as { data: Profile };
      if ((await nameDigest(profile.name)) !== name)
        return reply(error(404, "changed"));
      const result = await this.portraits.get(
        profile,
        hit.expires,
        this.upstream,
      );
      return result
        ? reply({
            status: 200,
            body: { data: result.data },
            reuseUntil: result.expires,
          })
        : reply(error(503, "media"));
    }
    const result = await this.cached(target, key);
    if (target.playerId && name && result.status === 200) {
      const { data } = result.body as { data: { name: string } };
      if ((await nameDigest(data.name)) !== name)
        return reply(error(404, "changed"));
    }
    if (!detail || result.status !== 200) return reply(result);

    // Validate the box first. Missing IDs or quota failure must not fan out.
    const body = result.body as { data: Players };
    if (!id || this.eligible.get(id) !== target.fixture)
      return reply(error(404, "game"));
    const parts = await Promise.all(
      sides.map(async (side) => {
        const rows = body.data[side];
        if (
          (detail[2] && detail[2] !== side) ||
          !rows.length ||
          rows.some((row) => row.id === null)
        )
          return;
        const roster = route(`/api/games/${id}/roster/${side}`, this.eligible);
        if (roster) return this.cached(roster, key);
      }),
    );
    // Each side keeps its own deadline, error and retry policy. Never cache the bundle.
    const rosters: Record<string, unknown> = {};
    for (const [i, part] of parts.entries()) {
      if (!part) continue;
      rosters[sides[i]] = {
        ...(part.body as object),
        seconds: Math.max(
          0,
          Math.floor(((part.reuseUntil ?? 0) - Date.now()) / 1000),
        ),
        retryAfter: part.retry,
        twoWayStatus: part.twoWayStatus?.(),
      };
    }
    return reply({ ...result, body: { ...body, rosters } });
  }
  private async cached(
    target: NonNullable<ReturnType<typeof route>>,
    key: string,
  ): Promise<Result> {
    const cacheKey = target.cacheKey ?? target.path;
    const hit = this.cache.get(cacheKey);
    if (hit && hit.expires > Date.now()) return hit.result;
    let work = this.pending.get(cacheKey);
    if (!work) {
      work = this.load(target, key)
        .catch(() => error(502, "upstream"))
        .then((result) => {
          if (result.status === 502) this.remember(cacheKey, result, 30);
          return result;
        })
        .finally(() => this.pending.delete(cacheKey));
      this.pending.set(cacheKey, work);
    }
    return work;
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

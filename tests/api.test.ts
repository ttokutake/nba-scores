import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vitest";
import { games, players, profile, standings } from "../server/adapter.ts";
import { Gateway } from "../server/api.ts";
import type { Budget } from "../server/quota.ts";
import worker, { Scores } from "../server/worker.ts";
import { nameDigest } from "../src/identity.ts";
import { codes, japan, shift } from "../src/model.ts";

function memoryGateway(upstream: typeof fetch) {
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

const date = "2026-12-26";
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(date));
});
afterEach(() => {
  vi.useRealTimers();
});
const path = `/api/games/${date}`;
const request = (route = path) =>
  new Request(`https://nba-scores.tadatoshi-tokutake.workers.dev${route}`);
const base = { success: true, date, tz: "Asia/Tokyo" };
const envelope = { ...base, data: [] };

// 実際の公式日程を使うのは日付だけ。以下の ID、得点、選手記録は合成データ。
// https://www.nba.com/christmas/schedule
const schedule = [
  ["SAS", "NYK", "25T17:00", "02:00"],
  ["MIA", "BOS", "25T19:30", "04:30"],
  ["PHI", "LAL", "25T22:00", "07:00"],
  ["OKC", "MIN", "26T01:00", "10:00"],
  ["DEN", "GSW", "26T03:30", "12:30"],
];
const fixtures = schedule.map(([away, home, utc], i) => ({
  id: i + 1,
  league: { slug: "nba" },
  start: `2026-12-${utc}:00Z`,
  status: "NS",
  home: { abbreviation: home, score: 0 },
  away: { abbreviation: away, score: 0 },
}));

test("Christmas in Japan, including the UTC date boundary", () => {
  const result = games({ ...base, data: fixtures.toReversed() }, date);
  assert.deepEqual(
    result.map((g) => [g.away.code, g.home.code, g.time]),
    schedule.map(([a, h, , t]) => [a, h, t]),
  );
  assert.ok(
    result.every((g) => g.home.score === null && g.status === "試合前"),
  );
  assert.equal(japan(new Date("2026-12-25T15:00Z")), `${date}T00:00`);
  assert.throws(() => games({ ...base, data: fixtures }, "2026-12-25"));
  assert.throws(() =>
    games(
      { ...base, data: [{ ...fixtures[0], start: "2026-12-25T14:59:00Z" }] },
      date,
    ),
  );
});

test("logos require a matching NBA team, provider ID and exact HTTPS URL", () => {
  const logo = "https://sportapi.ai/api/basketball/teams/16/logo";
  const parse = (id: number, logo_url?: string) =>
    games(
      {
        ...base,
        data: [{ ...fixtures[0], home: { abbreviation: "GS", id, logo_url } }],
      },
      date,
    )[0].home.logo;
  assert.equal(parse(16, logo), logo);
  assert.equal(parse(30, logo), null);
  assert.equal(parse(16), null);
  for (const url of [
    `${logo}?key=x`,
    logo.replace("sportapi.ai", "sportapi.ai.invalid"),
    logo.replace("/16/", "/30/"),
    logo.replace("https:", "http:"),
  ])
    assert.equal(parse(16, url), null);
});

test("zero, missing and finished scores", () => {
  const [live, final] = games(
    {
      ...base,
      data: [
        {
          ...fixtures[0],
          status: "Q1",
          clock: "11:36",
          away: { abbreviation: "SAS" },
        },
        {
          ...fixtures[1],
          status: "FT",
          home: { abbreviation: "BOS", score: 110, periods: [20, 30, 30, 30] },
        },
      ],
    },
    date,
  );
  assert.equal(live.home.score, 0);
  assert.equal(live.away.score, null);
  assert.equal(live.status, "1Q 11:36");
  assert.equal(final.status, "試合終了");
  assert.equal(final.home.score, 110);
  assert.equal(final.home.periods.length, 4);
});

test("player data only includes visible fields", () => {
  const box = players(
    {
      success: true,
      game: { id: 1 },
      data: {
        home: [
          {
            player: { id: 123, name: "A", position: "G", private: "hidden" },
            starter: true,
            pts: 0,
            minutes: 6,
          },
        ],
        away: [
          {
            player: { name: "B", position: " " },
            starter: "false",
            dnp: "Not playing",
            pts: 0,
          },
        ],
      },
    },
    1,
  );
  assert.deepEqual(box.home[0], {
    id: 123,
    name: "A",
    position: "G",
    starter: true,
    pts: 0,
    dnp: false,
    min: 6,
    reb: null,
    ast: null,
    fgm: null,
    fga: null,
    tpm: null,
    tpa: null,
    tov: null,
    oreb: null,
    dreb: null,
    blk: null,
    stl: null,
  });
  assert.equal(box.away[0].dnp, true);
  assert.equal(box.away[0].position, null);
  assert.equal(box.away[0].starter, null);
});

test("all 30 teams, split by conference and ordered", () => {
  const result = standings({
    success: true,
    league: { slug: "nba" },
    data: ["Eastern Conference", "Western Conference"].map((group, i) => ({
      group,
      table: codes
        .slice(i * 15, i * 15 + 15)
        .map((abbreviation, index) => ({
          position: index + 1,
          team: { abbreviation, id: index < 2 ? 19 : undefined },
          won: 0,
          lost: 0,
          win_pct: 0,
          games_behind: 0,
        }))
        .reverse(),
    })),
  });
  assert.deepEqual(
    [...result.east, ...result.west].map((r) => r.code),
    codes,
  );
  assert.equal(result.west.length, 15);
  assert.equal(result.east[0].gb, 0);
  assert.equal(
    result.east[0].logo,
    "https://sportapi.ai/api/basketball/teams/19/logo",
  );
  assert.equal(result.east[1].logo, null);
  assert.equal(result.east[2].logo, null);
});

test("API allows only exact paths, conceals credentials and collapses parallel calls", async () => {
  let calls = 0;
  const gateway = memoryGateway(async (url, init) => {
    calls++;
    assert.equal(
      String(url),
      "https://sportapi.ai/api/basketball/games/date/" +
        date +
        "?tz=Asia/Tokyo&league=nba",
    );
    assert.equal(new Headers(init?.headers).get("X-Api-Key"), "dummy");
    return Response.json({ ...envelope, extra: "hidden" });
  });
  for (const route of [
    "/api/games/2026-02-29",
    `${path}?url=x`,
    "/api/games/0/players",
    "/api/foo",
  ]) {
    assert.equal((await gateway.handle(request(route), "dummy")).status, 404);
  }
  assert.equal((await gateway.handle(request())).status, 503);
  assert.equal(calls, 0);
  const read = () => gateway.handle(request(), "dummy");
  const responses = await Promise.all([read(), read()]);
  for (const response of [...responses, await read()]) {
    assert.equal(response.status, 200);
    assert.deepEqual(Object.keys(await response.json()), ["data", "fetchedAt"]);
  }
  assert.equal(calls, 1);
});

test("429 pauses all paths and never relays upstream body", async () => {
  let calls = 0;
  const gateway = memoryGateway(async () => {
    calls++;
    return new Response("sensitive", {
      status: 429,
      headers: { "Retry-After": "3600" },
    });
  });
  for (const route of [path, "/api/standings"]) {
    const response = await gateway.handle(request(route), "dummy");
    assert.equal(response.status, 429);
    assert.ok(Number(response.headers.get("Retry-After")) > 3500);
    assert.deepEqual(await response.json(), { error: "limit" });
  }
  assert.equal(calls, 1);
});

test("errors consume quota, including concurrent reservations", async () => {
  vi.setSystemTime(new Date("2026-12-31T00:00Z"));
  for (const limits of [
    { day: 949, month: 1000 },
    { day: 5, month: 6799 },
  ]) {
    let stored = {
      ...limits,
      extra: 0,
      rosters: 0,
      until: 0,
      date: new Date().toISOString().slice(0, 10),
    };
    const gateway = new Gateway(
      {
        get: async () => stored,
        put: async (_, value) => {
          stored = value;
        },
      },
      async () => new Response("hidden", { status: 500 }),
    );
    const result = await Promise.all(
      [path, "/api/standings"].map((route) =>
        gateway.handle(request(route), "dummy"),
      ),
    );
    assert.deepEqual(
      result.map((r) => r.status),
      [502, 429],
    );
  }
});

test("Worker entry delegates to one object and fails closed without a key", async () => {
  const env: Parameters<typeof worker.fetch>[1] = {
    SCORES: {
      idFromName: (s: string) => s,
      get: () =>
        new Scores(
          {
            storage: { get: async () => undefined, put: async () => {} },
          },
          env,
        ),
    },
  };
  const response = await worker.fetch(request(), env, {});
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "unconfigured" });
});

test("only known NBA box scores are eligible, including after the list changes", async () => {
  const box = (n: number) => request(`/api/games/${n}/players`);
  let calls = 0;
  const gateway = memoryGateway(async (url) => {
    calls++;
    if (String(url).endsWith("/1/players"))
      return Response.json({
        success: true,
        game: { id: 1, league: { slug: "nba" } },
        data: { home: [], away: [] },
      });
    return Response.json(
      {
        ...base,
        data:
          calls === 1
            ? [
                { ...fixtures[0], status: "FT" },
                fixtures[1],
                { ...fixtures[2], status: "FT", has_boxscore: false },
              ]
            : [],
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  });
  assert.equal((await gateway.handle(box(1), "dummy")).status, 404);
  await gateway.handle(request(), "dummy");
  for (const n of [2, 3, 9999])
    assert.equal((await gateway.handle(box(n), "dummy")).status, 404);
  assert.equal((await gateway.handle(box(1), "dummy")).status, 200);
  await gateway.handle(request(), "dummy");
  assert.equal((await gateway.handle(box(1), "dummy")).status, 404);
  assert.equal(calls, 3);
  assert.throws(() =>
    games(
      { ...base, data: [{ ...fixtures[0], league: { slug: "other" } }] },
      date,
    ),
  );
  assert.throws(() =>
    players(
      {
        success: true,
        game: { id: 1, league: { slug: "other" } },
        data: { home: [], away: [] },
      },
      1,
    ),
  );
});

test("JST window, shared extra budget across restarts, and UTC reset", async () => {
  let calls = 0;
  let stored: Budget | undefined;
  const restart = () =>
    new Gateway(
      {
        get: async () => stored,
        put: async (_, v) => {
          stored = v;
        },
      },
      async () => {
        calls++;
        return new Response(null, { status: 500 });
      },
    );
  const gateway = restart();
  const read = (days: number, g = gateway) =>
    g.handle(request(`/api/games/${shift(date, days)}`), "dummy");
  for (const d of [-366, 181]) assert.equal((await read(d)).status, 404);
  assert.equal(calls, 0);
  for (const d of [-365, 180]) assert.equal((await read(d)).status, 502);
  assert.equal((await read(180)).status, 502);
  assert.equal(calls, 2);
  for (let d = 1; d <= 78; d++) await read(d);
  const next = restart();
  assert.equal((await read(79, next)).status, 429);
  assert.equal(calls, 80);
  assert.equal((await read(0, next)).status, 502);
  assert.equal(calls, 81);
  vi.setSystemTime(new Date(shift(date, 1)));
  assert.equal((await read(79, next)).status, 502);
  assert.equal(stored?.day, 1);
  assert.equal(stored?.month, 82);
});

test("monthly pacing reserves later days, including UTC month rollover", async () => {
  vi.setSystemTime(new Date("2026-12-01T23:59:59Z"));
  let stored = {
    date: "2026-12-01",
    day: 219,
    month: 219,
    until: 0,
    extra: 0,
    rosters: 0,
  };
  const gateway = new Gateway(
    {
      get: async () => stored,
      put: async (_, v) => {
        stored = v;
      },
    },
    async () => new Response(null, { status: 500 }),
  );
  const read = () => gateway.handle(request("/api/standings"), "dummy");
  const limited = await read();
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "1");
  vi.setSystemTime(new Date("2026-12-02"));
  assert.equal((await read()).status, 502);
  assert.equal(stored.month, 220);
  vi.setSystemTime(new Date("2027-01-01"));
  assert.equal((await read()).status, 502);
  assert.equal(stored.month, 1);
});

test("the upstream cache policy takes priority over local TTLs", async () => {
  for (const directive of [
    "no-store",
    "private",
    "no-cache",
    "max-age=0",
    "max-age=90, s-maxage=2",
  ]) {
    let calls = 0;
    const gateway = memoryGateway(async () => {
      calls++;
      return Response.json(envelope, {
        headers: { "Cache-Control": directive, Age: "1" },
      });
    });
    const read = () => gateway.handle(request(), "dummy");
    await read();
    await read();
    assert.equal(calls, directive.startsWith("max-age=90") ? 1 : 2);
    vi.setSystemTime(new Date(Date.now() + 1000));
    await read();
    assert.equal(calls, directive.startsWith("max-age=90") ? 2 : 3);
  }
});

test("rosters require eligible games and share one team cache across games and sides", async () => {
  const home = request("/api/games/1/roster/home");
  const away = request("/api/games/2/roster/away");
  let calls = 0;
  const gateway = memoryGateway(async (url) => {
    if (String(url).includes("/date/"))
      return Response.json({
        ...base,
        data: [
          { ...fixtures[0], status: "FT" },
          { ...fixtures[1], away: fixtures[0].home, status: "FT" },
          fixtures[2],
        ],
      });
    calls++;
    assert.equal(
      String(url),
      "https://sportapi.ai/api/basketball/teams/1/roster",
    );
    return Response.json({
      success: true,
      team: { id: 1 },
      data: [
        { id: 1, team_id: 1, name: "A", private: "hidden" },
        { id: 1, team_id: 1, name: "A" },
        { id: 2, team_id: 30, name: "B" },
        { id: 0, team_id: 1, name: "C" },
      ],
    });
  });
  assert.equal((await gateway.handle(home, "key")).status, 404);
  await gateway.handle(request(), "key");
  for (const path of [
    "/api/games/3/roster/home",
    "/api/games/1/roster/12",
    "/api/teams/1/roster",
    "/api/games/1/roster/home?team=1",
  ])
    assert.equal((await gateway.handle(request(path), "key")).status, 404);
  const responses = await Promise.all(
    [home, away].map((req) => gateway.handle(req, "key")),
  );
  for (const response of responses)
    assert.deepEqual((await response.json()).data, {
      members: [{ id: 1, name: "A" }],
    });
  vi.setSystemTime(Date.now() + 86399000);
  await gateway.handle(away, "key");
  assert.equal(calls, 1);
  vi.setSystemTime(Date.now() + 1000);
  await gateway.handle(home, "key");
  assert.equal(calls, 2);
});

test("roster requests honor no-store and share the secondary budget with a lower ceiling", async () => {
  let budget: Budget | undefined;
  const gateway = new Gateway(
    {
      get: async () => budget,
      put: async (_, b) => {
        budget = b;
      },
    },
    async (url) =>
      String(url).includes("/date/")
        ? Response.json({ ...base, data: [{ ...fixtures[0], status: "FT" }] })
        : Response.json(
            { success: true, team: { id: 1 }, data: [] },
            { headers: { "Cache-Control": "no-store" } },
          ),
  );
  await gateway.handle(request(), "key");
  const home = request("/api/games/1/roster/home");
  for (let i = 0; i < 30; i++)
    assert.equal((await gateway.handle(home, "key")).status, 200);
  assert.equal((await gateway.handle(home, "key")).status, 429);
  assert.equal(budget?.extra, 30);
  assert.equal(budget?.month, 31);
});

const finished = {
  ...fixtures[0],
  status: "FT",
  has_boxscore: true,
  updated_at: "2026-12-25T20:00:00Z",
  home: { abbreviation: "NYK", score: 100 },
  away: { abbreviation: "SAS", score: 90 },
};
const five = (offset: number, pts: number) =>
  Array.from({ length: 5 }, (_, i) => ({
    player: { id: offset + i, name: "Sample" },
    minutes: 48,
    pts,
    ast: 4,
    reb: 7,
    oreb: 2,
    dreb: 5,
    fgm: 8,
    fga: 17,
    tpm: 2,
    tpa: 4,
    tov: 1,
    blk: 0,
    stl: 1,
  }));
const complete = {
  success: true,
  game: { id: 1 },
  data: { home: five(1, 20), away: five(6, 18) },
};
const playerPath = "/api/games/1/players";

function simulation(
  schedule = finished,
  box: unknown = complete,
  headers: HeadersInit = {},
) {
  let calls = 0;
  const gateway = memoryGateway(async (url) => {
    if (String(url).endsWith("/players")) {
      calls++;
      return Response.json(box, { headers });
    }
    return Response.json({ ...base, data: [schedule] });
  });
  const read = (route = playerPath) => gateway.handle(request(route), "dummy");
  return { read, calls: () => calls };
}

test("final player TTL uses elapsed time across JST midnight, not the game date", async () => {
  for (const [elapsed, ttl] of [
    [0, 900],
    [10799, 900],
    [10800, 3600],
    [86399, 3600],
    [86400, 86400],
  ]) {
    vi.setSystemTime(Date.parse(finished.updated_at) + elapsed * 1000);
    const { read, calls } = simulation({ ...finished, status: "AOT" });
    await read(path);
    const [a, b] = await Promise.all([read(), read()]);
    assert.equal(a.headers.get("X-Reuse-Seconds"), String(ttl));
    assert.equal(b.status, 200);
    vi.setSystemTime(Date.now() + ttl * 1000 - 1000);
    assert.equal((await read()).headers.get("X-Reuse-Seconds"), "1");
    assert.equal(calls(), 1);
    vi.setSystemTime(Date.now() + 1000);
    await read();
    assert.equal(calls(), 2);
  }
});

test("a later schedule correction invalidates an older box before expiry", async () => {
  vi.setSystemTime(new Date("2026-12-28"));
  const schedule = { ...finished };
  const box = structuredClone(complete);
  const { read, calls } = simulation(schedule, box);
  await read(path);
  await read();
  vi.setSystemTime(Date.now() + 1800_000);
  schedule.updated_at = new Date().toISOString();
  box.data.home[0].ast = 7;
  await read(path);
  const result = await read();
  assert.equal((await result.json()).data.home[0].ast, 7);
  assert.equal(result.headers.get("X-Reuse-Seconds"), "900");
  assert.equal(calls(), 2);
});

test("only complete, consistent final scores qualify for longer reuse", async () => {
  vi.setSystemTime(new Date("2026-12-28"));
  for (const status of ["NS", "CANC", "POST", "unknown"]) {
    const { read, calls } = simulation({ ...finished, status });
    await read(path);
    assert.equal((await read()).status, 404);
    assert.equal(calls(), 0);
  }
  for (const { read } of [
    simulation({ ...finished, status: "Q3" }),
    simulation({ ...finished, updated_at: "" }),
    simulation({ ...finished, updated_at: "2026-12-31T00:00:00Z" }),
    simulation({ ...finished, home: { ...finished.home, score: 101 } }),
    simulation(finished, { ...complete, game: { id: 1, status: "Q4" } }),
    simulation(finished, { ...complete, data: { home: [], away: [] } }),
    simulation(finished, {
      ...complete,
      data: {
        ...complete.data,
        away: five(6, 18).map((p) => ({ ...p, reb: null })),
      },
    }),
  ]) {
    await read(path);
    assert.equal((await read()).headers.get("X-Reuse-Seconds"), "900");
  }
});

test("short provider freshness and storage prohibitions apply to both layers", async () => {
  vi.setSystemTime(new Date("2026-12-28"));
  for (const policy of ["no-cache", "no-store", "private", "max-age=0"]) {
    const { read, calls } = simulation(finished, complete, {
      "Cache-Control": policy,
    });
    await read(path);
    assert.equal((await read()).headers.has("X-Reuse-Seconds"), false);
    await read();
    assert.equal(calls(), 2);
  }
  const { read } = simulation(finished, complete, {
    "Cache-Control": "max-age=90,s-maxage=50",
    Age: "10",
    Expires: new Date(Date.now() + 30000).toUTCString(),
  });
  await read(path);
  assert.equal((await read()).headers.get("X-Reuse-Seconds"), "30");
});

test("profiles keep stage and team splits, percentages and AST/TO from the same sample", () => {
  const base = {
    season: "2025-26",
    league: { slug: "nba" },
    stage: "regular",
    team: { id: 31 },
    games: 10,
    ast: 5.2,
    tov: 1.5,
  };
  const data = profile(
    {
      success: true,
      data: {
        id: 1,
        name: "Sample",
        seasons: [
          {
            ...base,
            totals: { ast: 52, tov: 15 },
            fg_pct: 53.7,
            tp_pct: 0,
            oreb: 0,
            dreb: 3.1,
          },
          { ...base, team: { id: 12 }, totals: { ast: 51 }, tov: 2 },
          { ...base, stage: "playoffs", games: 2, totals: { ast: 9, tov: 0 } },
          { ...base, season: "2026-27", stage: undefined, ast: 0 },
          { ...base, tov: undefined },
        ],
        last_games: [
          {
            start: "2026-12-26T18:00:00Z",
            league_id: 1,
            fgm: 0,
            fga: 0,
            tpm: 0,
            tpa: 0,
            ftm: 0,
            fta: 3,
            ast: 2,
            reb: 7,
          },
          {
            start: "2026-12-25T18:00:00Z",
            league_id: 1,
            dnp: "Out",
            tov: 0,
            oreb: 1,
            dreb: 2,
          },
        ],
      },
    },
    1,
  );
  assert.deepEqual(
    data.seasons.map((r) => [r.stage, r.team, r.astTo]),
    [
      ["", "POR", 0],
      ["regular", "POR", 52 / 15],
      ["regular", "MIN", 2.6],
      ["playoffs", "POR", null],
      ["regular", "POR", null],
    ],
  );
  const row = data.seasons[1];
  assert.deepEqual(
    [row.fg, row.three, row.ft, row.oreb, row.dreb],
    [53.7, 0, null, 0, 3.1],
  );
  const [played, out] = data.recent;
  assert.deepEqual(
    [played.ftm, played.fta, out.ftm, out.fta],
    [0, 3, null, null],
  );
  assert.deepEqual(
    [
      played.day,
      played.fgm,
      played.fga,
      played.tpm,
      played.tpa,
      played.tov,
      played.oreb,
      played.dreb,
    ],
    ["2026-12-27", 0, 0, 0, 0, null, null, null],
  );
  assert.deepEqual([out.dnp, out.tov, out.oreb, out.dreb], [true, 0, 1, 2]);
});

test("profiles require an NBA record, share pending work, honor expiry and never expose raw details", async () => {
  let calls = 0;
  const gateway = memoryGateway(async (url) => {
    if (String(url).endsWith("league=nba"))
      return Response.json({
        ...base,
        data: [{ ...fixtures[0], status: "FT" }],
      });
    if (String(url).endsWith("/games/1/players"))
      return Response.json({
        success: true,
        game: { id: 1 },
        data: { home: [{ player: { id: 42, name: "Sample" } }], away: [] },
      });
    if (String(url).endsWith("/teams/1/roster"))
      return Response.json({
        success: true,
        team: { id: 1 },
        data: [{ id: 43, team_id: 1, name: "Another" }],
      });
    calls++;
    const id = Number(new URL(String(url)).pathname.split("/").at(-1));
    assert.equal(
      url,
      `https://sportapi.ai/api/basketball/players/${id}?stage=all`,
    );
    return Response.json(
      {
        success: true,
        data: {
          id,
          name: id === 43 ? "Another" : "Sample",
          jersey: 0,
          birth_date: "2000-12-27",
          birth_place: " Portland ",
          country: "USA",
          private: "hidden",
          seasons: [
            { season: "2025-26", league: { slug: "nba" }, games: 25, ast: 0 },
            {
              season: "2026-27",
              league: { slug: "nba" },
              team: { id: 15 },
              fg_pct: 51.2,
            },
            { season: "2020-21", league: { slug: "other" } },
          ],
          last_games: [
            {
              league_id: 1,
              start: "2026-12-25T16:00:00Z",
              pts: 0,
              opponent: { id: 34 },
            },
            { league_id: 5, start: "2026-12-25T16:00:00Z" },
          ],
        },
      },
      {
        headers: {
          "cache-control": id === 42 ? "max-age=40" : "no-store",
          age: "10",
        },
      },
    );
  });
  const get = async (id: string) => {
    const req = request(`/api/players/${id}`);
    req.headers.set(
      "X-Player-Name-Hash",
      await nameDigest(id === "43" ? "Another" : "Sample"),
    );
    return gateway.handle(req, "key");
  };
  assert.equal((await get("42")).status, 404);
  await gateway.handle(request(), "key");
  assert.equal((await get("42")).status, 404);
  await gateway.handle(request("/api/games/1/players"), "key");
  for (const id of ["0", "042", "42/", "42?x=1", "43", "9999999999"])
    assert.equal((await get(id)).status, 404);
  assert.equal(calls, 0);
  const unsigned = () => gateway.handle(request("/api/players/42"), "key");
  const denied = await unsigned();
  assert.equal(denied.status, 404);
  assert.deepEqual(await denied.json(), { error: "changed" });
  assert.equal(calls, 0);
  const [first, second] = await Promise.all([get("42"), get("42")]);
  assert.equal((await unsigned()).status, 404);
  assert.equal(calls, 1);
  assert.equal(first.headers.get("X-Reuse-Seconds"), "30");
  assert.equal(second.status, 200);
  const { data } = await first.json();
  assert.equal(data.age, 25);
  assert.equal(data.birthDate, "2000-12-27");
  assert.equal(data.birthPlace, "Portland");
  assert.equal(data.country, "USA");
  assert.equal(data.jersey, "0");
  assert.equal(data.seasons.length, 2);
  assert.equal(data.seasons[0].team, "OKC");
  assert.equal(data.seasons[1].ast, 0);
  assert.equal(data.recent.length, 1);
  assert.equal(data.recent[0].day, date);
  assert.equal(data.recent[0].opponent, "WSH");
  assert.equal(data.recent[0].pts, 0);
  assert.equal(data.recent[0].ast, null);
  assert.doesNotMatch(
    JSON.stringify(data),
    /birth_date|birth_place|hidden|private/,
  );
  await get("42");
  assert.equal(calls, 1);
  vi.setSystemTime(Date.now() + 30000);
  await get("42");
  assert.equal(calls, 2);
  await gateway.handle(request("/api/games/1/roster/home"), "key");
  for (let i = 0; i < 2; i++) {
    const response = await get("43");
    assert.equal(response.status, 200);
    assert.equal(response.headers.has("X-Reuse-Seconds"), false);
  }
  assert.equal(calls, 4);
  vi.setSystemTime(Date.now() + 86400000);
  assert.equal((await get("43")).status, 404);
  assert.equal(calls, 4);
});

test("a verified player survives an idle restart, with gates and quota intact", async () => {
  const records = new Map<string, unknown>([["unrelated", "untouched"]]);
  let calls = 0,
    reads = 0,
    writes = 0;
  let name = "Sample";
  const create = () =>
    new Gateway(
      {
        get: async () => records.get("quota") as Budget | undefined,
        put: async (k, v) => {
          records.set(k, v);
        },
      },
      async (url) => {
        calls++;
        if (String(url).endsWith("league=nba"))
          return Response.json({
            ...base,
            data: [{ ...fixtures[0], status: "FT" }],
          });
        if (String(url).endsWith("/games/1/players"))
          return Response.json({
            success: true,
            game: { id: 1 },
            data: { home: [{ player: { id: 42, name: "Sample" } }], away: [] },
          });
        if (String(url).endsWith("/teams/1/roster"))
          return Response.json(
            {
              success: true,
              team: { id: 1 },
              data: [{ id: 43, name: "Extra", team_id: 1 }],
            },
            { headers: { "Cache-Control": "private, no-store" } },
          );
        return Response.json({ success: true, data: { id: 42, name } });
      },
      undefined,
      {
        get: async (k) => {
          reads++;
          return structuredClone(
            records.get(k) as [string, number][] | undefined,
          );
        },
        put: async (k, v) => {
          writes++;
          records.set(k, structuredClone(v));
        },
      },
    );
  const original = create();
  await original.handle(request(), "test");
  await Promise.all(
    ["players", "roster/home"].map((s) =>
      original.handle(request(`/api/games/1/${s}`), "test"),
    ),
  );
  const start = Date.now();
  const access = async (g: Gateway, id: number, player: string) => {
    const req = request(`/api/players/${id}`);
    req.headers.set("X-Player-Name-Hash", await nameDigest(player));
    return g.handle(req, "test");
  };
  assert.equal(calls, 3);
  assert.equal(records.get("unrelated"), "untouched");
  assert.doesNotMatch(
    JSON.stringify(records.get("player-access:v1")),
    /Sample|Extra|team_id/,
  );
  vi.setSystemTime(start + 23 * 3600000);
  const cold = create();
  for (const [id, player] of [
    [43, "Extra"],
    [99, "Sample"],
    [42, "Someone Else"],
  ] as const)
    assert.equal((await access(cold, id, player)).status, 404);
  assert.equal(calls, 3);
  const pair = await Promise.all([
    access(cold, 42, "Sample"),
    access(cold, 42, "Sámple"),
  ]);
  assert.deepEqual(
    pair.map((r) => r.status),
    [200, 200],
  );
  assert.equal((await access(cold, 42, "Sample")).status, 200);
  for (const [id, player] of [
    [42, "Other"],
    [99, "Sample"],
    [42, ""],
  ] as const) {
    const req = request(`/api/players/${id}/media`);
    if (player) req.headers.set("X-Player-Name-Hash", await nameDigest(player));
    assert.equal((await cold.handle(req, "test")).status, 404);
  }
  assert.equal(calls, 4);
  assert.equal((records.get("quota") as Budget).month, 4);
  assert.equal(reads, 2);
  assert.ok(writes <= 2);
  name = "Other";
  const wrong = await access(create(), 42, "Sample");
  assert.equal(wrong.status, 404);
  assert.deepEqual(await wrong.json(), { error: "changed" });
  vi.setSystemTime(start + 86400000);
  assert.equal((await access(create(), 42, "Sample")).status, 404);
  assert.equal(calls, 5);
  assert.equal(records.get("unrelated"), "untouched");
});

test("成績を再取得しても、キャッシュ済みの名簿で確認した同一選手の期限は短縮しない", async () => {
  const start = Date.now();
  const calls: string[] = [];
  const gateway = memoryGateway(async (url) => {
    const endpoint = String(url).split("/basketball/")[1];
    calls.push(endpoint);
    if (endpoint.startsWith("games/date/"))
      return Response.json({ ...base, data: [finished] });
    if (endpoint === "games/1/players")
      return Response.json(complete, {
        headers: { "Cache-Control": "max-age=30", Age: "20" },
      });
    if (endpoint === "teams/1/roster")
      return Response.json(
        {
          success: true,
          team: { id: 1 },
          data: [{ id: 1, name: "Sámple", team_id: 1 }],
        },
        { headers: { "Cache-Control": "max-age=60" } },
      );
    return Response.json({ success: true, data: { id: 1, name: "Sample" } });
  });
  const read = (req: Request) => gateway.handle(req, "test");
  const player = async (id: number, name: string) => {
    const req = request(`/api/players/${id}`);
    req.headers.set("X-Player-Name-Hash", await nameDigest(name));
    return (await read(req)).status;
  };
  await read(request());
  const detail = () => read(request("/api/games/1/detail/home"));
  assert.equal((await detail()).status, 200);
  vi.setSystemTime(start + 10000);
  assert.equal((await detail()).status, 200);
  assert.deepEqual(calls.slice(1), [
    "games/1/players",
    "teams/1/roster",
    "games/1/players",
  ]);
  vi.setSystemTime(start + 20000);
  assert.equal(await player(2, "Sample"), 404);
  assert.equal(await player(1, "Other"), 404);
  assert.equal(await player(1, "Sample"), 200);
  assert.equal(await player(1, "Sample"), 200);
  vi.setSystemTime(start + 60000);
  assert.equal(await player(1, "Sample"), 404);
  assert.deepEqual(calls.slice(4), ["players/1?stage=all"]);
});

test("保存禁止の照合は既存の保存期限を消去も延長もしない", async () => {
  const { PlayerAccess } = await import("../server/eligibility.ts");
  const hash = await nameDigest("Test");
  const rows = [{ id: 1, name: "Test" }];
  let saved: [string, number][] = [];
  const restart = () =>
    new PlayerAccess({
      get: async () => saved,
      put: async (_, v) => {
        saved = v;
      },
    });
  const start = Date.now();
  await restart().record(rows, 60000);
  const original = saved;
  const live = restart();
  await live.record(rows, 10000);
  vi.setSystemTime(start + 10000);
  assert.equal(await live.allows(1, ""), false);
  assert.equal(await live.allows(1, hash), true);
  await live.record([...rows, { id: 2, name: "Test" }], 0);
  assert.deepEqual(saved, original);
  assert.equal(await restart().allows(1, hash), true);
  assert.equal(await restart().allows(2, hash), false);
  vi.setSystemTime(start + 60000);
  assert.equal(await restart().allows(1, hash), false);
  assert.equal(await live.allows(1, hash), true);
  await live.record(rows, 5000);
  vi.setSystemTime(start + 65000);
  assert.equal(await restart().allows(1, hash), false);
  assert.equal(await live.allows(1, hash), true);
  vi.setSystemTime(start + 10000 + 86400000);
  assert.equal(await live.allows(1, hash), false);
});

test("eligibility caps at 1200 and respects shorter retention and storage failures", async () => {
  const { PlayerAccess } = await import("../server/eligibility.ts");
  const hash = await nameDigest("Test");
  let saved: [string, number][] = [];
  const create = () =>
    new PlayerAccess({
      get: async () => saved,
      put: async (_, v) => {
        saved = v;
      },
    });
  const access = create();
  await access.record(
    Array.from({ length: 1201 }, (_, i) => ({ id: i + 1, name: "Test" })),
    30000,
  );
  assert.equal(saved.length, 1200);
  assert.ok(Buffer.byteLength(JSON.stringify(saved)) < 110000);
  const cold = create();
  assert.equal(await cold.allows(1, hash), false);
  assert.equal(await cold.allows(2, hash), true);
  vi.setSystemTime(Date.now() + 30000);
  assert.equal(await cold.allows(2, hash), false);
  const broken = new PlayerAccess({
    get: async () => {
      throw Error("storage");
    },
    put: async () => {
      throw Error("storage");
    },
  });
  assert.equal(await broken.allows(2, hash), false);
  await broken.record([{ id: 2, name: "Test" }], 60000);
  assert.equal(await broken.allows(2, hash), true);
});

const detailPath = "/api/games/1/detail";
function detailFixture(
  options: {
    box?: unknown;
    extra?: number;
    rosters?: number;
    fail?: number;
  } = {},
) {
  let budget: Budget | undefined = {
    date,
    day: 0,
    month: 0,
    until: 0,
    extra: options.extra ?? 0,
    rosters: options.rosters ?? 0,
  };
  const calls: string[] = [];
  let active = 0,
    peak = 0;
  const gateway = new Gateway(
    {
      get: async () => budget,
      put: async (_, value) => {
        budget = value;
      },
    },
    async (url) => {
      const endpoint = String(url).split("/basketball/")[1];
      calls.push(endpoint);
      if (endpoint.startsWith("games/date/"))
        return Response.json({ ...base, data: [finished] });
      if (endpoint === "games/1/players")
        return Response.json(options.box ?? complete);
      active++;
      peak = Math.max(active, peak);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      const team = Number(endpoint.split("/")[1]);
      if (team === 22 && options.fail)
        return new Response(null, {
          status: options.fail,
          headers: { "Retry-After": "120" },
        });
      return Response.json(
        { success: true, team: { id: team }, data: [] },
        {
          headers: {
            "Cache-Control": team === 1 ? "public, max-age=400" : "no-store",
          },
        },
      );
    },
  );
  const read = (url = detailPath) => gateway.handle(request(url), "test");
  return {
    read,
    calls,
    get budget() {
      return budget;
    },
    get peak() {
      return peak;
    },
  };
}

test("one detail fetch coalesces a validated box and two concurrent rosters with independent lifetimes", async () => {
  const f = detailFixture();
  for (const url of [
    detailPath,
    `${detailPath}/invalid`,
    `${detailPath}?team=1`,
  ])
    assert.equal((await f.read(url)).status, 404);
  assert.equal(f.calls.length, 0);
  await f.read(path);
  const pair = await Promise.all([f.read(), f.read()]);
  assert.equal(f.peak, 2);
  for (const r of pair) {
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("Cache-Control"), "private, no-store");
    assert.equal(r.headers.get("X-Reuse-Seconds"), "3600");
    const { data, rosters } = await r.json();
    assert.equal(data.home.length, 5);
    assert.equal(rosters.home.seconds, 400);
    assert.equal(rosters.away.seconds, 0);
    assert.deepEqual(rosters.away.data.members, []);
  }
  assert.equal(f.budget?.extra, 3);
  assert.equal(f.budget?.rosters, 2);
  assert.equal(f.budget?.month, 4);
  await f.read(`${detailPath}/home`);
  assert.equal(f.calls.length, 4);
  await f.read();
  assert.deepEqual(f.calls.slice(1), [
    "games/1/players",
    "teams/1/roster",
    "teams/22/roster",
    "teams/22/roster",
  ]);
});
test("detail never bypasses the shared secondary, roster, and Retry-After gates", async () => {
  for (const opt of [
    { extra: 79 },
    { extra: 78 },
    { rosters: 29 },
    { rosters: 30 },
    { fail: 429 },
    { fail: 502 },
  ]) {
    const f = detailFixture(opt);
    await f.read(path);
    const first = await (await f.read()).json();
    const denied = opt.extra === 79 || opt.rosters === 30;
    assert.equal(first.data.away.length, 5);
    if (denied) assert.equal(first.rosters.home.error, "limit");
    else assert.deepEqual(first.rosters.home.data.members, []);
    assert.equal(
      first.rosters.away.error,
      opt.fail === 502 ? "upstream" : "limit",
    );
    if (opt.fail === 429) assert.equal(first.rosters.away.retryAfter, 120);
    const count = f.calls.length;
    assert.equal(count, opt.fail ? 4 : denied ? 2 : 3);
    assert.ok((f.budget?.extra ?? 0) <= 80);
    assert.ok((f.budget?.rosters ?? 0) <= 30);
    assert.equal((await f.read()).status, 200);
    assert.equal(f.calls.length, count);
  }
});
test("skip only the unidentified side, or both if the box fails", async () => {
  const box = {
    ...complete,
    data: { ...complete.data, away: [{ player: { name: "Unnamed" } }] },
  };
  const f = detailFixture({ box });
  await f.read(path);
  const { rosters } = await (await f.read()).json();
  assert.deepEqual(rosters.home.data.members, []);
  assert.equal(rosters.away, undefined);
  assert.equal(f.calls.length, 3);
  const bad = detailFixture({ box: { success: false } });
  await bad.read(path);
  assert.equal((await bad.read()).status, 502);
  assert.equal(bad.calls.length, 2);
});

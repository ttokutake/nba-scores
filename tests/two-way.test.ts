import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vitest";
import { Gateway } from "../server/api.ts";
import type { Budget } from "../server/quota.ts";
import { indexRoster, TwoWay, type TwoWayStore } from "../server/two-way.ts";

const now = Date.parse("2026-12-27T01:00:00Z");
const hour = 3600000;
const csv = [
  "player,team_id,league_id,player_id,extra,supplemental_status,season",
  ...Array.from(
    { length: 30 },
    (_, i) =>
      `José Test,${1610612737 + i},00,${i + 1},"test,ignored",${i === 27 ? 1 : 0},2027`,
  ),
].join("\r\n");
const p = { name: "JOSE test", team_id: 34, id: 401 };
function mock(initial?: Parameters<TwoWayStore["put"]>[1]) {
  let entry = initial;
  const storage: TwoWayStore = {
    get: async () => entry,
    put: async (_, v) => {
      entry = v;
    },
  };
  const config = {
    csv,
    updated: now,
    fail: false,
    corrupt: false,
    calls: 0,
    limited: false,
    gate: undefined as Promise<void> | undefined,
    policy: "",
  };
  const start = (background?: (task: Promise<void>) => void) =>
    new TwoWay(
      storage,
      async (url) => {
        config.calls++;
        await config.gate;
        if (config.fail) throw Error("offline");
        if (config.limited)
          return new Response(null, {
            status: 429,
            headers: { "Retry-After": "7200" },
          });
        if (
          url !==
          "https://github.com/sportsdataverse/sportsdataverse-data/releases/download/nba_stats_rosters/rosters_2027.csv"
        )
          throw Error("unexpected request");
        return new Response(config.csv, {
          headers: {
            "Cache-Control": config.policy,
            "Last-Modified": new Date(config.updated).toUTCString(),
            "Content-Length": String(
              Buffer.byteLength(config.csv) + Number(config.corrupt),
            ),
            "Content-Disposition": "attachment; filename=rosters_2027.csv",
          },
        });
      },
      background,
    );
  return { config, start, saved: () => JSON.stringify(entry) };
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});
afterEach(() => vi.useRealTimers());
test("one daily index across callers and restarts, downgrades and changes", async () => {
  const { config, start, saved } = mock();
  const source = start();
  const labels = await source.forRoster({ data: [p] }, "WSH", 34);
  assert.equal(labels?.(), undefined);
  await Promise.all([source.refresh(), source.refresh()]);
  assert.deepEqual(labels?.()?.ids, [401]);
  assert.doesNotMatch(saved(), /Jose|ignored|player_id/i);
  const restored = start();
  await restored.refresh();
  assert.deepEqual(
    (await restored.forRoster({ data: [p] }, "WSH", 34))?.()?.ids,
    [401],
  );
  assert.equal(config.calls, 1);
  vi.setSystemTime(now + 24 * hour);
  assert.equal(labels?.(), undefined);
  config.csv = csv.replace(",1,2027", ",0,2027");
  config.updated = Date.now();
  await source.refresh();
  assert.equal(config.calls, 2);
  assert.equal(labels?.(), undefined);
});
test("missing names, homonyms, trade or another NBA team never match", async () => {
  const source = mock().start();
  await source.refresh();
  for (const data of [
    [{ ...p, name: "" }],
    [p, { ...p, name: "Different" }],
    [p, { ...p, id: 8 }],
    [{ ...p, team_id: 9 }],
    [{ ...p, name: "José Tester" }],
  ]) {
    assert.equal((await source.forRoster({ data }, "WSH", 34))?.(), undefined);
  }
  assert.equal(
    (await source.forRoster({ data: [{ ...p, team_id: 9 }] }, "MIA", 9))?.(),
    undefined,
  );
});
test("missing teams, invalid rows, unknown codes and four two-way players fail closed", async () => {
  for (const bad of [
    csv.split("\r\n").slice(0, -1).join("\n"),
    csv.replace("supplemental_status", "other"),
    csv.replace(",1,2027", ",2,2027"),
    csv.replace("José Test", ""),
    csv.replace("test,ignored", '"test,ignored'),
    csv +
      [31, 32, 33]
        .map((n) => `\nPlayer ${n},1610612764,00,${n},"test,ignored",1,2027`)
        .join(""),
  ])
    await assert.rejects(indexRoster(bad, 2027));
});
test("expiry uses release timestamp, failed refresh cannot prolong the previous index", async () => {
  for (const patch of [
    { fail: true },
    { corrupt: true },
    { updated: now + 1000 },
    { updated: now - 36 * hour },
  ]) {
    vi.setSystemTime(now);
    const { config, start } = mock();
    config.updated = now - 35 * hour;
    const source = start();
    await source.refresh();
    const labels = await source.forRoster({ data: [p] }, "WSH", 34);
    assert.deepEqual(labels?.()?.ids, [401]);
    vi.setSystemTime(now + hour);
    assert.equal(labels?.(), undefined);
    vi.setSystemTime(now + 24 * hour);
    Object.assign(config, { updated: Date.now() }, patch);
    if (patch.updated !== undefined) config.updated = patch.updated + 24 * hour;
    await source.refresh();
    await source.refresh();
    assert.equal(labels?.(), undefined);
    assert.ok(config.calls <= 4);
  }
});

test("a homonym on the source team removes only the ambiguous match", async () => {
  const { start, config } = mock();
  config.csv += "\nJOSE TEST,1610612764,00,90,X,0,2027";
  const source = start();
  await source.refresh();
  assert.equal(
    (await source.forRoster({ data: [p] }, "WSH", 34))?.(),
    undefined,
  );
});

test("更新をまとめ、再起動しても有効な索引を再利用する", async () => {
  const { start, config } = mock();
  const source = start();
  await Promise.all([source.refresh(), source.refresh()]);
  assert.equal(config.calls, 1);
  vi.setSystemTime(now + 20 * hour);
  const restored = start();
  await restored.refresh();
  assert.equal(config.calls, 1);
  assert.equal(restored.status(), "ready");
  assert.deepEqual(
    (await restored.forRoster({ data: [p] }, "WSH", 34))?.()?.ids,
    [401],
  );
});
test("a temporary failure recovers on demand with the cached roster and no duplicate fetch", async () => {
  const { start, config } = mock();
  const source = start();
  const labels = await source.forRoster({ data: [p] }, "WSH", 34);
  config.fail = true;
  await source.refresh();
  assert.equal(source.status(), "network");
  assert.equal(labels?.(), undefined);
  vi.setSystemTime(now + hour - 1);
  await start().refresh();
  assert.equal(config.calls, 1);
  config.fail = false;
  vi.setSystemTime(now + hour);
  await Promise.all([source.refresh(), source.refresh()]);
  assert.equal(config.calls, 2);
  assert.deepEqual(labels?.()?.ids, [401]);
});
test("honor rate limit and final CSV cache policy, back off after consecutive failures", async () => {
  const { start, config } = mock();
  config.limited = true;
  const source = start();
  await source.refresh();
  assert.equal(source.status(), "csv-429");
  vi.setSystemTime(now + hour);
  await start().refresh();
  assert.equal(config.calls, 1);
  config.limited = false;
  config.policy = "private, no-store";
  vi.setSystemTime(now + 2 * hour);
  const again = start();
  await again.refresh();
  assert.equal(again.status(), "cache-policy");
  assert.equal(
    (await again.forRoster({ data: [p] }, "WSH", 34))?.(),
    undefined,
  );
  vi.setSystemTime(now + 8 * hour - 1);
  await start().refresh();
  assert.equal(config.calls, 2);
  vi.setSystemTime(now + 8 * hour);
  config.policy = "";
  const restored = start();
  await restored.refresh();
  assert.equal(restored.status(), "ready");
  assert.equal(config.calls, 3);
});

test("保存済みの予約期限まで再取得せず、期限後に一度だけ照会する", async () => {
  for (const issue of [undefined, "release-403", "csv-403", "interrupted"]) {
    vi.setSystemTime(now);
    const { config, start } = mock({ next: now + hour, issue });
    const current = start();
    await current.refresh();
    assert.equal(current.status(), issue ?? "unavailable");
    assert.equal(config.calls, 0);
    vi.setSystemTime(now + hour);
    await Promise.all([current.refresh(), current.refresh()]);
    assert.equal(current.status(), "ready");
    assert.equal(config.calls, 1);
  }
});

test("公開資材以外のホストへのリダイレクトを拒否する", async () => {
  let calls = 0;
  const blocked = new TwoWay(
    { get: async () => undefined, put: async () => {} },
    async () => {
      calls++;
      return new Response(null, {
        status: 302,
        headers: { location: "https://other.invalid/file.csv" },
      });
    },
  );
  await blocked.refresh();
  assert.equal(blocked.status(), "redirect");
  assert.equal(calls, 1);
});

function detailFixture() {
  const { config, start } = mock();
  config.updated = now - 36 * hour + 15000;
  let pending: Promise<void> | undefined;
  const source = start((task) => {
    pending = task;
  });
  let quota: Budget | undefined;
  let boxes = 0,
    home = 0,
    away = 0;
  const day = "2026-12-27";
  const gateway = new Gateway(
    {
      get: async () => quota,
      put: async (_, b) => {
        quota = b;
      },
    },
    async (url) => {
      const path = new URL(String(url)).pathname;
      const json = (body: object, policy: string) =>
        Response.json(
          { success: true, ...body },
          { headers: { "Cache-Control": policy } },
        );
      if (path.endsWith(day))
        return json(
          {
            date: day,
            tz: "Asia/Tokyo",
            data: [
              {
                id: 1,
                league: { slug: "nba" },
                start: new Date(now).toISOString(),
                status: "Q1",
                home: { abbreviation: "WAS" },
                away: { abbreviation: "OKC" },
              },
            ],
          },
          "max-age=900",
        );
      if (path.endsWith("/players"))
        return json(
          {
            game: { id: 1 },
            data: {
              home: [{ player: { id: 401, name: p.name }, pts: ++boxes }],
              away: [{ player: { id: 7, name: "Visitor" } }],
            },
          },
          boxes === 1 ? "max-age=10" : "max-age=60",
        );
      if (path.endsWith("/34/roster")) {
        home++;
        return json({ team: { id: 34 }, data: [p] }, "max-age=120");
      }
      assert.ok(path.endsWith("/15/roster"));
      return json(
        {
          team: { id: 15 },
          data: [{ team_id: 15, id: 7, name: `Visitor ${++away}` }],
        },
        away === 1 ? "max-age=20" : "no-store",
      );
    },
    source,
  );
  const get = (path: string) =>
    gateway.handle(new Request(`https://nba.test/api/games/${path}`), "test");
  return {
    get,
    day,
    config,
    wait: () => pending,
    counts: () => [boxes, home, away, config.calls],
  };
}

test("pending labels share one read-only check across both rosters without extending their lifetime", async () => {
  const { get, day, config, counts } = detailFixture();
  config.csv += '\nVisitor 1,1610612760,00,31,"test,ignored",1,2027';
  let resume!: () => void;
  config.gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  assert.equal((await get("1/contracts")).status, 404);
  await get(day);
  const { rosters } = await (await get("1/detail")).json();
  const home = rosters.home.data.pendingContracts;
  const away = rosters.away.data.pendingContracts;
  assert.notEqual(home, away);
  const check = get("1/contracts");
  resume();
  const { data } = await (await check).json();
  assert.deepEqual(data[home].ids, [401]);
  assert.deepEqual(data[away].ids, [7]);
  vi.setSystemTime(now + 15000);
  assert.deepEqual(await (await get("1/contracts")).json(), { data: {} });
  vi.setSystemTime(now + 121000);
  assert.deepEqual(await (await get("1/contracts")).json(), { data: {} });
  assert.deepEqual(counts(), [1, 1, 1, 1]);
});

test("detail reassembles fresh components across box, 2W, away and no-store boundaries", async () => {
  const { get, day, config, wait, counts } = detailFixture();
  await get(day);
  await wait();
  config.fail = true;
  for (const [second, points, visitor] of [
    [0, 1, 1],
    [10, 2, 1],
    [15, 2, 1],
    [20, 2, 2],
    [21, 2, 3],
  ]) {
    vi.setSystemTime(now + second * 1000);
    const response = await get("1/detail");
    const { data, rosters } = await response.json();
    await wait();
    assert.equal(response.status, 200);
    assert.deepEqual(counts(), [points, 1, visitor, second < 15 ? 1 : 2]);
    assert.equal(data.home[0].pts, points);
    assert.equal(rosters.home.data.members[0].id, p.id);
    assert.equal(rosters.home.seconds, 120 - second);
    assert.equal(rosters.away.data.members[0].name, `Visitor ${visitor}`);
    assert.equal(rosters.away.seconds, Math.max(0, 20 - second));
    if (second < 15) assert.deepEqual(rosters.home.data.twoWay.ids, [p.id]);
    else assert.equal(rosters.home.data.twoWay, undefined);
  }
});

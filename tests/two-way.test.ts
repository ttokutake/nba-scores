import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vitest";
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
    policy: "",
  };
  const start = () =>
    new TwoWay(storage, async (url) => {
      config.calls++;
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
    });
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

test("legacy failure reservations recover and fresh snapshots still survive restarts", async () => {
  const { start, config } = mock({ next: now + 23 * hour });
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

test("recover from the old REST 403, limit redirects to the public asset host", async () => {
  const { config, start } = mock({ next: now + hour, issue: "release-403" });
  const current = start();
  await current.refresh();
  assert.equal(current.status(), "ready");
  assert.equal(config.calls, 1);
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

import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vitest";
import { Gateway } from "../server/api.ts";
import { type Budget, Quota } from "../server/quota.ts";

const now = Date.parse("2026-12-31T23:58:00Z");
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});
afterEach(() => vi.useRealTimers());

function setup(initial?: Budget) {
  let saved = initial;
  let calls = 0;
  let writes = 0;
  let offline = false;
  const restart = () =>
    new Gateway(
      {
        get: async (key) => {
          assert.equal(key, "quota");
          return saved;
        },
        put: async (key, value) => {
          assert.equal(key, "quota");
          if (offline) throw Error("write failed");
          saved = value;
          writes++;
        },
      },
      async () => {
        calls++;
        return new Response(null, {
          status: 429,
          headers: { "Retry-After": new Date(now + 300000).toUTCString() },
        });
      },
    );
  return {
    restart,
    setOffline(value: boolean) {
      offline = value;
    },
    counts: () => [calls, writes],
    saved: () => saved,
  };
}

const read = (g: Gateway) =>
  g.handle(new Request("https://example.org/api/standings"), "test");

test("SportAPI HTTP-date pauses persist through a UTC month change and restart", async () => {
  const f = setup();
  const first = await read(f.restart());
  assert.equal(first.headers.get("Retry-After"), "300");
  vi.setSystemTime(now + 180000);
  const waiting = await read(f.restart());
  assert.equal(waiting.headers.get("Retry-After"), "120");
  assert.deepEqual(f.counts(), [1, 2]);
  vi.setSystemTime(now + 300000);
  await read(f.restart());
  assert.deepEqual(f.counts(), [2, 4]);
  assert.equal(f.saved()?.month, 1);
});

test("a corrupt counter must not authorize a call or replace the stored budget", async () => {
  const f = setup({
    date: "2026-12-31",
    day: 5,
    month: Number.NaN,
    until: 0,
    extra: 0,
    rosters: 0,
  });
  assert.equal((await read(f.restart())).status, 502);
  assert.deepEqual(f.counts(), [0, 0]);
});

test("当日の追加枠や名簿枠が欠けていれば新規予約しない", async () => {
  for (const key of ["extra", "rosters"]) {
    const record = {
      date: "2026-12-31",
      day: 80,
      month: 100,
      until: 0,
      extra: 80,
      rosters: 30,
    };
    Reflect.deleteProperty(record, key);
    const f = setup(record);
    assert.equal((await read(f.restart())).status, 502);
    assert.deepEqual(f.counts(), [0, 0]);
  }
});

test("前日の追加枠が欠けても月の使用量と待機期限を引き継ぐ", async () => {
  const f = setup({
    date: "2026-12-30",
    day: 80,
    month: 5000,
    until: now + 30000,
  } as Budget);
  assert.equal((await read(f.restart())).headers.get("Retry-After"), "30");
  assert.deepEqual(f.counts(), [0, 0]);
  vi.setSystemTime(now + 30000);
  await read(f.restart());
  assert.equal(f.saved()?.month, 5001);
  assert.equal(f.saved()?.day, 1);
  assert.equal(f.saved()?.extra, 0);
  assert.equal(f.saved()?.rosters, 0);
});

test("a failed reservation blocks the request without poisoning the queue", async () => {
  const f = setup({
    date: "2026-12-31",
    day: 5,
    month: 10,
    until: 0,
    extra: 0,
    rosters: 0,
  });
  const api = f.restart();
  f.setOffline(true);
  assert.equal((await read(api)).status, 502);
  assert.deepEqual(f.counts(), [0, 0]);
  f.setOffline(false);
  vi.setSystemTime(now + 30001);
  assert.equal((await read(api)).status, 429);
  assert.deepEqual(f.counts(), [1, 2]);
  assert.equal(f.saved()?.day, 6);
});

test("out-of-order 429 responses cannot shorten a shared pause", async () => {
  let saved: Budget | undefined;
  let writes = 0;
  const quota = new Quota({
    get: async () => saved,
    put: async (_, value) => {
      saved = value;
      writes++;
    },
  });
  const times = await Promise.all([
    quota.pause("300"),
    quota.pause("20"),
    quota.reserve({ extra: false }),
  ]);
  assert.deepEqual(times, [300, 300, 300]);
  assert.equal(saved?.day, 0);
  assert.equal(writes, 2);
});

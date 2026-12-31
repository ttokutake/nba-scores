import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { test } from "vitest";

const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(
  require.resolve("wrangler/package.json"),
)("miniflare");

type State = {
  days: number;
  now: number;
  until: number;
  left: { day: number; month: number; extra: number; roster: number };
  event: { kind: string; sent: boolean };
};
function budget(base: number, { now, left, until }: State) {
  return {
    date: new Date(base + now * 1000).toISOString().slice(0, 10),
    day: 950 - left.day,
    month: 6800 - left.month,
    extra: 80 - left.extra,
    rosters: 30 - left.roster,
    until: until ? base + until * 1000 : 0,
  };
}

test("Quint boundary traces agree with reservations and durable writes in SQLite workerd", async () => {
  const bundle = await build({
    configFile: false,
    envDir: false,
    logLevel: "error",
    build: {
      ssr: fileURLToPath(new URL("./spec/quota-worker.ts", import.meta.url)),
      write: false,
      target: "esnext",
    },
  });
  if (!("output" in bundle)) throw Error("Expected a Worker bundle");
  const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      cf: false,
      workers: [
        {
          name: "test",
          modules: [
            {
              type: "ESModule",
              path: "ledger.js",
              contents: bundle.output[0].code,
            },
          ],
          compatibilityDate: config.compatibility_date,
          outboundService: () => {
            throw Error("Unexpected network access");
          },
          durableObjects: { LEDGER: { className: "Ledger", useSQLite: true } },
        },
      ],
    }),
  );
  const dir = mkdtempSync(join(tmpdir(), "quota-"));
  try {
    execFileSync(process.execPath, [
      require.resolve("@informalsystems/quint/dist/src/cli.js"),
      "test",
      "tests/spec/quota.qnt",
      "--backend",
      "typescript",
      "--out-itf",
      join(dir, "{test}.json"),
    ]);
    const ns = await mf.getDurableObjectNamespace("LEDGER");
    const files = readdirSync(dir);
    assert.deepEqual(files.sort(), [
      "dailyTest.json",
      "pacingTest.json",
      "pauseTest.json",
      "subsetsTest.json",
    ]);
    for (const file of files) {
      const { states }: { states: State[] } = JSON.parse(
        readFileSync(join(dir, file), "utf8"),
        (_, v) => (v?.["#bigint"] === undefined ? v : Number(v["#bigint"])),
      );
      const [start, ...steps] = states;
      const base = Date.UTC(2028, 1, 30 - start.days, 23, 59, 59);
      const initial = budget(base, start);
      const stub = ns.get(ns.idFromName(file));
      const replay = async (race: boolean) => {
        const response = await stub.fetch("https://test.invalid/", {
          method: "POST",
          body: JSON.stringify({
            initial,
            base,
            steps: race ? [] : steps,
            race,
          }),
        });
        assert.equal(response.status, 200);
        return response.json();
      };
      let saved = initial;
      const expected = steps.map((s) => {
        const pause = ["short", "long"].includes(s.event.kind);
        if (pause || s.event.sent) saved = budget(base, s);
        // Denial before midnight waits one second and must not rewrite the ledger.
        const retry = s.until > s.now ? s.until - s.now : s.event.sent ? 0 : 1;
        return { retry, saved };
      });
      assert.deepEqual(await replay(false), expected, file);
      if (file === "dailyTest.json") {
        const last = expected[0].saved;
        assert.deepEqual(await replay(true), {
          statuses: [502, 502, 429],
          charged: [last],
          saved: last,
        });
      }
    }
  } finally {
    await mf.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
}, 20000);

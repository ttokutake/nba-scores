import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";
import { codes } from "../src/model.ts";

const require = createRequire(import.meta.url);
const {
  Miniflare,
  convertV4MiniflareOptions,
  Response: Reply,
} = createRequire(require.resolve("wrangler/package.json"))("miniflare");
const origin = "https://scores.invalid";
const empty = "https://empty.invalid";
const anon = "https://anonymous.invalid";
const date = "2026-12-26";
const games = `/api/games/${date}`;
const testKey = "synthetic-key";
const upstream = "https://sportapi.ai/api/basketball/";

function fixture(path: string) {
  if (path === "standings/nba") {
    return {
      success: true,
      league: { slug: "nba" },
      season: "test",
      data: ["Eastern Conference", "Western Conference"].map((group, i) => ({
        group,
        table: codes.slice(i * 15, i * 15 + 15).map((abbreviation, j) => ({
          team: { abbreviation },
          position: j + 1,
          won: 23 - j,
          lost: 7 + j,
          win_pct: (23 - j) / 30,
          games_behind: j,
          last10: "6-4",
          streak: "W2",
        })),
      })),
    };
  }
  if (path === "games/2/players") {
    return {
      success: true,
      game: { id: 2 },
      data: {
        home: [
          { player: { name: "Sample Player" }, pts: 0, minutes: 5, reb: 0 },
        ],
        away: [{ player: { name: "Sample B" }, dnp: "Out" }],
      },
    };
  }
  if (path === `games/date/${date}?tz=Asia/Tokyo&league=nba`) {
    return {
      success: true,
      date,
      tz: "Asia/Tokyo",
      data: [
        {
          id: 2,
          league: { slug: "nba" },
          start: "2026-12-26T03:00:00Z",
          status: "FT",
          has_boxscore: true,
          venue: "Arena",
          home: { abbreviation: "POR", score: 102, periods: [20, 20, 30, 32] },
          away: { abbreviation: "MIN", score: 100, periods: [20, 20, 30, 30] },
        },
      ],
    };
  }
  return null;
}

test("実 Worker で認証、配信物、試合、順位、エラーを検証する", async ({
  page,
}) => {
  test.setTimeout(90000);
  const contents = readFileSync("bundle/release/index.js", "utf8");
  const config = JSON.parse(
    readFileSync("bundle/release/wrangler.jsonc", "utf8"),
  );
  const digest = createHash("sha256").update(contents).digest("hex");
  const bundle = { type: "ESModule", path: "index.js", contents };
  const calls: string[] = [];
  const errors: string[] = [];
  const outboundService = async (req: Request) => {
    calls.push(req.url);
    if (
      !req.url.startsWith(upstream) ||
      req.headers.get("X-Api-Key") !== testKey ||
      req.headers.has("cookie")
    )
      return new Reply(null, { status: 403 });
    const path = req.url.slice(upstream.length);
    if (path === "games/3/players")
      return new Reply("sensitive", { status: 401 });
    if (path === "games/4/players")
      return new Reply("sensitive", {
        status: 429,
        headers: { "Retry-After": "3600" },
      });
    const data = fixture(path);
    return data
      ? Reply.json({ ...data, internal: "sensitive" })
      : new Reply("sensitive", { status: 500 });
  };
  // Simulate only the Access context. Anonymous requests run the untouched entry.
  const viewer = {
    type: "ESModule",
    path: "viewer.js",
    contents: `
 import worker from "./index.js";
 export {Scores} from "./index.js";
 export default {fetch(req,env){return worker.fetch(req,env,{access:{}})}};`,
  };
  const common = {
    compatibilityDate: config.compatibility_date,
    outboundService,
    durableObjects: { SCORES: { className: "Scores", useSQLite: true } },
  };
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      cf: false,
      workers: [
        {
          ...common,
          name: "viewer",
          modules: [viewer, bundle],
          bindings: { SPORTAPI_KEY: testKey },
        },
        {
          ...common,
          name: "anonymous",
          routes: ["anonymous.invalid/*"],
          modules: [bundle],
        },
        {
          ...common,
          name: "empty",
          routes: ["empty.invalid/*"],
          modules: [viewer, bundle],
        },
      ],
    }),
  );
  try {
    const assets = [
      "/index.html",
      ...readdirSync("dist/assets").map((n) => `/assets/${n}`),
    ];
    for (const path of [
      "/",
      ...assets,
      games,
      "/api/standings",
      "/api/games/2/players",
    ]) {
      const denied = await mf.dispatchFetch(anon + path, {
        headers: { "Cf-Access-Jwt-Assertion": "forged" },
      });
      expect(denied.status).toBe(403);
      expect(await denied.text()).toBe("");
      const response = await mf.dispatchFetch(empty + path);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      if (path.startsWith("/api/")) {
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({ error: "unconfigured" });
      } else {
        expect(response.status).toBe(200);
        expect(await response.text()).toEqual(
          readFileSync(`dist${path === "/" ? "/index.html" : path}`, "utf8"),
        );
      }
    }
    expect(calls).toHaveLength(0);
    expect((await mf.dispatchFetch(`${origin + games}?url=other`)).status).toBe(
      404,
    );
    expect(
      (await mf.dispatchFetch(origin + games, { method: "POST" })).status,
    ).toBe(405);
    expect(calls).toHaveLength(0);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.clock.setFixedTime(new Date("2026-12-25T03:00:00Z"));
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (![empty, origin].includes(url.origin)) return route.abort();
      const r = await mf.dispatchFetch(url.href);
      const body = await r.text();
      expect(body).not.toContain(testKey);
      expect(body).not.toContain("sensitive");
      await route.fulfill({
        status: r.status,
        headers: Object.fromEntries(r.headers),
        body,
      });
    });
    const fits = async () =>
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(empty);
      await expect(page.getByText("データ接続の準備中です")).toBeVisible();
      await fits();
      await page.getByRole("link", { name: "順位表" }).tap();
      await expect(page.locator("li")).toHaveCount(15);
      await page.getByText("ウェスタン").tap();
      await expect(page.getByText("GSW")).toBeVisible();
      await fits();
      await page.getByRole("link", { name: "日程・結果" }).tap();
      await page.getByLabel("前日").tap();
      await expect(page.getByLabel("日付を選択")).toHaveValue("2026-12-24");
      await page.getByText("今日", { exact: true }).tap();
      await expect(page.getByLabel("日付を選択")).toHaveValue("2026-12-25");
      await page.goto(origin);
      await page.getByLabel("翌日").tap();
      await expect(page.locator(".game")).toContainText("12:00");
      await fits();
      await page.locator(".game").tap();
      await expect(page.getByText("Sample Player")).toBeVisible();
      await page.reload();
      await expect(page.locator(".players tbody td").nth(1)).toHaveText("0");
      await expect(page.locator(".players tbody td").last()).toHaveText("–");
      await fits();
      await page.locator('[data-side="away"]').tap();
      await expect(page.getByText("欠場")).toBeVisible();
      await page.goBack();
      await expect(page.getByLabel("日付を選択")).toHaveValue(date);
      await page.getByRole("link", { name: "順位表" }).tap();
      await expect(page.locator(".rank tbody tr")).toHaveCount(15);
      await page.getByText("ウェスタン").tap();
      await expect(page.locator(".rank tbody")).toContainText(
        "ティンバーウルブズ",
      );
      await fits();
    }
    for (const [id, status, code] of [
      [3, 502, "auth"],
      [5, 502, "upstream"],
      [4, 429, "limit"],
      [6, 429, "limit"],
    ] as const) {
      const response = await mf.dispatchFetch(
        `${origin}/api/games/${id}/players`,
      );
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ error: code });
    }
    expect(calls.filter((url) => url.endsWith("/2/players"))).toHaveLength(1);
    expect(calls.some((url) => url.endsWith("/6/players"))).toBe(false);
    await page.getByRole("link", { name: "日程・結果" }).tap();
    await page.getByLabel("日付を選択").fill("2026-12-27");
    await expect(page.getByRole("alert")).toContainText("利用上限");
    expect(errors).toEqual([]);
    writeFileSync("bundle/tested.sha256", `${digest}\n`);
    console.log("workerd SHA-256", digest);
  } finally {
    await mf.dispose();
  }
});

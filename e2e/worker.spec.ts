import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, type Locator, test } from "@playwright/test";
import { codes, japan, shift } from "../src/model.ts";

const require = createRequire(import.meta.url);
const {
  Miniflare,
  convertV4MiniflareOptions,
  Response: Reply,
} = createRequire(require.resolve("wrangler/package.json"))("miniflare");
const origin = "https://nba-scores.tadatoshi-tokutake.workers.dev";
const date = japan().slice(0, 10);
const yesterday = shift(date, -1);
const datePath = (n: number) =>
  `games/date/${shift(date, n)}?tz=Asia/Tokyo&league=nba`;
const games = `/api/games/${date}`;
const testKey = "synthetic-key";
const upstream = "https://sportapi.ai/api/basketball/";

const teamIds = [
  19, 30, 7, 14, 27, 26, 21, 28, 9, 17, 1, 10, 2, 25, 34, 24, 11, 16, 18, 33, 5,
  20, 12, 3, 15, 6, 31, 32, 22, 29,
];
function fixture(path: string, rosterChanged: boolean) {
  if (path === "standings/nba") {
    return {
      success: true,
      league: { slug: "nba" },
      season: "2026-27",
      updated_at: "2026-12-26T07:30:00Z",
      data: ["Eastern Conference", "Western Conference"].map((group, i) => ({
        group,
        table: codes.slice(i * 15, i * 15 + 15).map((abbreviation, j) => ({
          team: { abbreviation, id: teamIds[i * 15 + j] },
          position: j + 1,
          won: j === 14 ? 11 : 82 - j * 5,
          lost: j * 5,
          win_pct: j === 14 ? 11 / 81 : (82 - j * 5) / 82,
          games_behind: j === 14 ? 70.5 : j * 5,
          last10: "6-4",
          streak: "W2",
        })),
      })),
    };
  }
  if (path === "players/100?stage=all")
    return {
      success: true,
      data: {
        id: 100,
        name: "New Alexander-Washington",
        birth_date: "1999-02-29",
        birth_place: " ",
        country: null,
      },
    };
  if (path === "players/1?stage=all" || path === "players/3?stage=all")
    return {
      success: true,
      data: {
        id: path === "players/1?stage=all" ? 1 : 3,
        name: path === "players/1?stage=all" ? "Sample Player" : "Sample B",
        team: { id: 31 },
        jersey: "00",
        position: "PG",
        height_cm: 191,
        weight_kg: 88,
        birth_date: "1999-01-01",
        birth_place: "Sample City & District <X>",
        country: "USA",
        seasons: ["2026-27", "2025-26", "2025-26"].map((season, i) => ({
          season,
          stage: i === 2 ? "playoffs" : "regular",
          team: { id: 31 },
          league: { slug: "nba" },
          games: i === 2 ? 6 : 34,
          minutes: 29.3,
          pts: 17.2,
          ast: 8.1,
          reb: 4.5,
          stl: 1.2,
          blk: 0,
          oreb: 0,
          dreb: 4.5,
          tov: i === 2 ? 0 : 2.1,
          fg_pct: i === 2 ? 100 : 54.1,
          tp_pct: i === 2 ? null : 38.7,
          ft_pct: 90,
        })),
        last_games: Array.from({ length: 8 }, (_, i) => ({
          start: `2026-12-${25 - i}T18:30:00Z`,
          opponent: { id: 12 },
          league_id: 1,
          result: "W",
          dnp: i === 2 ? "Out" : null,
          minutes: 37,
          pts: 0,
          ast: i === 1 ? 0 : 10,
          reb: 4,
          ...(i === 3
            ? {}
            : {
                fgm: i === 1 ? 0 : 12,
                fga: i === 1 ? 0 : 22,
                tpm: i === 1 ? 1 : 0,
                tpa: i === 1 ? 1 : 3,
                ftm: i === 1 ? 0 : 5,
                fta: i === 1 ? 0 : 6,
                tov: i === 1 ? 0 : 2,
                oreb: 1,
                dreb: 3,
              }),
          stl: 2,
          blk: 0,
        })),
      },
    };
  if (path === "teams/31/roster")
    return {
      success: true,
      team: { id: 31 },
      data: [
        { id: 1, name: "Sample Player", team_id: 31 },
        { id: 3, name: "Now traded", team_id: 31 },
        { id: 100, name: "New Alexander-Washington", team_id: 31 },
        {
          id: 103,
          name: rosterChanged ? "Different Player" : "Alex Smith",
          team_id: 31,
        },
        { id: 102, name: "Éric Green", team_id: 31 },
        { id: 101, name: "alex smith", team_id: 31 },
      ],
    };
  if (path === "games/2/players") {
    const starters = Array.from({ length: 5 }, (_, i) => ({
      player: {
        id: i + 10,
        name: `Christopher Alexander-Washington ${i}`,
        position: "C",
      },
      starter: true,
    }));
    return {
      success: true,
      game: { id: 2 },
      data: {
        home: [
          {
            player: { id: 1, name: "Sample Player", position: "F" },
            starter: true,
            pts: 0,
            minutes: 5,
            reb: 5,
            ast: 6,
            fgm: 0,
            fga: 12,
            tpm: 0,
            tpa: 0,
            tov: 2,
            oreb: 2,
            dreb: 3,
            blk: 1,
            stl: 0,
          },
          {
            player: { id: 2, name: "Alexandros Antetokounmpo" },
            minutes: 40,
            fgm: 12,
            fga: 22,
            ast: 4,
            tov: 0,
            tpa: 3,
          },
          {
            ...starters[1],
            fgm: 12,
            fga: 12,
            tpm: 10,
            tpa: 10,
            ast: 1,
            tov: 3,
          },
          { ...starters[2], fgm: 5, fga: 16, tpm: 2, tpa: 3, ast: 0, tov: 2 },
          { ...starters[3], fgm: 0, fga: 0, ast: 0, tov: 0 },
          starters[4],
        ],
        away: [
          {
            player: { id: 3, name: "Sample B", position: "G" },
            starter: false,
            dnp: "Out",
          },
          ...starters.map(({ player, ...rest }, i) => ({
            ...rest,
            player: { ...player, id: i + 20 },
          })),
          {
            player: { id: 4, name: "Bench Player" },
            starter: false,
            ast: 12,
            tov: 1,
            fgm: 1,
            fga: 8,
          },
        ],
      },
    };
  }
  if (path === datePath(0)) {
    return {
      success: true,
      date,
      tz: "Asia/Tokyo",
      data: [
        {
          id: 2,
          league: { slug: "nba" },
          start: `${date}T03:00:00Z`,
          status: "FT",
          has_boxscore: true,
          venue: "Arena",
          home: {
            abbreviation: "POR",
            id: 31,
            logo_url: `${upstream}teams/31/logo`,
            score: 102,
            periods: [20, 20, 30, 32],
          },
          away: {
            abbreviation: "MIN",
            id: 12,
            logo_url: `${upstream}teams/12/logo`,
            score: 100,
            periods: [20, 20, 30, 30],
          },
        },
      ],
    };
  }
  return null;
}

async function checkAlignment(rows: Locator, first: number, last = first + 2) {
  for (let column = first; column <= last; column++) {
    const spreads = await rows
      .locator(`td:nth-child(${column})`)
      .evaluateAll((cells) => {
        const positions = new Map<string, number[]>();
        for (const cell of cells) {
          const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
          const range = document.createRange();
          while (walker.nextNode()) {
            const node = walker.currentNode;
            for (const [i, char] of Array.from(
              node.textContent ?? "",
            ).entries()) {
              if (!"|%".includes(char)) continue;
              range.setStart(node, i);
              range.setEnd(node, i + 1);
              const xs = positions.get(char) ?? [];
              xs.push(range.getBoundingClientRect().left);
              positions.set(char, xs);
            }
          }
        }
        return Array.from(
          positions.values(),
          (xs) => Math.max(...xs) - Math.min(...xs),
        );
      });
    expect(spreads).toHaveLength(column === first + 2 ? 1 : 2);
    expect(Math.max(...spreads)).toBeLessThan(1);
  }
}

test("実 Worker で公開ホスト、配信物、試合、順位、エラーを検証する", async ({
  page,
  browserName,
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
  const now = new Date();
  const season = now.getUTCFullYear() + Number(now.getUTCMonth() >= 9);
  const csv = [
    "team_id,league_id,season,player_id,player,supplemental_status",
    ...Array.from(
      { length: 30 },
      (_, i) =>
        `${1610612737 + i},00,${season},${i + 1},Sample Player,${i === 20 ? 1 : 0}`,
    ),
    `1610612757,00,${season},50,New Alexander-Washington,1`,
    `1610612757,00,${season},51,Alex Smith,1`,
  ].join("\n");
  const queries = { people: 0, photos: 0 };
  const external: string[] = [];
  let releaseAvailable = false;
  let releaseGate: Promise<void> | undefined;
  let rosterChanged = false;
  let transientRoster = false;
  let missingAway = false;
  const outboundService = async (req: Request) => {
    if (!req.url.startsWith(upstream)) {
      expect(req.headers.has("X-Api-Key")).toBe(false);
      const url = new URL(req.url);
      if (
        url.origin === "https://www.wikidata.org" ||
        url.origin === "https://commons.wikimedia.org"
      ) {
        expect(req.headers.get("User-Agent")).toContain("NBA-Scores");
        expect(url.searchParams.get("maxlag")).toBe("5");
        const headers = { "Cache-Control": "public, max-age=3600" };
        const file = "Sample Player 2025.jpg";
        const claim = (value: unknown) => [
          { rank: "normal", mainsnak: { datavalue: { value } } },
        ];
        if (url.origin === "https://www.wikidata.org") {
          const name = url.searchParams.get("titles")?.split("|")[0];
          if (
            name !== "Sample Player" &&
            name !== "New Alexander-Washington" &&
            name !== "Sample B"
          )
            return new Reply(null, { status: 404 });
          queries.people++;
          const hasPhoto = name === "Sample Player";
          return Reply.json(
            {
              entities: {
                [hasPhoto
                  ? "Q32860369"
                  : name === "Sample B"
                    ? "Q27662581"
                    : "Q133066148"]: {
                  sitelinks: { enwiki: { title: name } },
                  claims: {
                    P31: claim({ id: "Q5" }),
                    P106: claim({ id: "Q3665646" }),
                    P3647: claim(
                      hasPhoto
                        ? "1628983"
                        : name === "Sample B"
                          ? "1627936"
                          : "123",
                    ),
                    P18: hasPhoto ? claim(file) : [],
                  },
                },
              },
            },
            { headers },
          );
        }
        queries.photos++;
        return Reply.json(
          {
            query: {
              pages: [
                {
                  title: `File:${file}`,
                  imageinfo: [
                    {
                      thumburl: `https://thumb.wikimedia.org/wikipedia/commons/thumb/1/12/Sample_Player_2025.jpg/250px-Sample_Player_2025.jpg?w=${page.viewportSize()?.width}`,
                      extmetadata: {
                        Artist: { value: "Example" },
                        LicenseShortName: { value: "CC BY-SA 4.0" },
                        LicenseUrl: {
                          value:
                            "https://creativecommons.org/licenses/by-sa/4.0/",
                        },
                      },
                    },
                  ],
                },
              ],
            },
          },
          { headers },
        );
      }
      external.push(req.url);
      if (!releaseAvailable) return new Reply(null, { status: 503 });
      if (
        req.url ===
        `https://github.com/sportsdataverse/sportsdataverse-data/releases/download/nba_stats_rosters/rosters_${season}.csv`
      )
        return new Reply(null, {
          status: 302,
          headers: {
            location: "https://release-assets.githubusercontent.com/mock",
            "Cache-Control": "no-cache",
          },
        });
      if (req.url === "https://release-assets.githubusercontent.com/mock") {
        await releaseGate;
        return new Reply(csv, {
          headers: {
            "Last-Modified": now.toUTCString(),
            "Content-Length": String(Buffer.byteLength(csv)),
            "Content-Disposition": `attachment; filename=rosters_${season}.csv`,
          },
        });
      }
      return new Reply(null, { status: 403 });
    }
    calls.push(req.url);
    if (
      !req.url.startsWith(upstream) ||
      req.headers.get("X-Api-Key") !== testKey ||
      req.headers.has("cookie")
    )
      return new Reply(null, { status: 403 });
    const path = req.url.slice(upstream.length);
    if (path === datePath(3)) return new Reply("sensitive", { status: 401 });
    if (path === datePath(4))
      return new Reply("sensitive", {
        status: 429,
        headers: { "Retry-After": "3600" },
      });
    const data = fixture(path, rosterChanged);
    if (transientRoster && path === "teams/31/roster")
      return Reply.json(data, { headers: { "Cache-Control": "no-store" } });
    if (path === "players/3?stage=all" && data) {
      const totals = { pts: 11, ast: 0, reb: 3, stl: 0, blk: 1 };
      (data.data as { seasons: unknown[] }).seasons.push({
        season: "2023-24",
        stage: "playoffs",
        team: { id: 16 },
        league: { slug: "nba" },
        games: 1,
        totals,
        ...totals,
      });
    }
    if (missingAway && path === "games/2/players" && data) {
      const box = data.data as { away: { player: { id?: number } }[] };
      delete box.away[1].player.id;
    }
    return data
      ? Reply.json({ ...data, internal: "sensitive" })
      : new Reply("sensitive", { status: 500 });
  };
  expect(config).toMatchObject({
    name: "nba-scores",
    main: "index.js",
    workers_dev: true,
    preview_urls: false,
    secrets: { required: ["SPORTAPI_KEY"] },
    routes: [],
    observability: { enabled: false },
    durable_objects: { bindings: [{ name: "SCORES", class_name: "Scores" }] },
    migrations: [{ tag: "v1", new_sqlite_classes: ["Scores"] }],
  });
  expect(config).not.toHaveProperty("route");
  expect(config).not.toHaveProperty("assets");
  const options = (configured: boolean) =>
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      cf: false,
      workers: [
        {
          name: config.name,
          modules: [bundle],
          bindings: configured ? { SPORTAPI_KEY: testKey } : {},
          compatibilityDate: config.compatibility_date,
          outboundService,
          durableObjects: { SCORES: { className: "Scores", useSQLite: true } },
        },
      ],
    });
  const mf = new Miniflare(options(true));
  let empty = new Miniflare(options(false));
  let current = empty;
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
      const denied = await mf.dispatchFetch(`https://preview.invalid${path}`);
      expect(denied.status).toBe(403);
      expect(await denied.text()).toBe("");
      expect(denied.headers.get("cache-control")).toBe("private, no-store");
      const response = await empty.dispatchFetch(origin + path);
      const policy = path.startsWith("/assets/")
        ? "private, max-age=31536000, immutable"
        : "private, no-store";
      expect(response.headers.get("cache-control")).toBe(policy);
      if (path.startsWith("/api/")) {
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({ error: "unconfigured" });
      } else {
        expect(response.status).toBe(200);
        expect(await response.text()).toEqual(
          readFileSync(`dist${path === "/" ? "/index.html" : path}`, "utf8"),
        );
        const head = await empty.dispatchFetch(origin + path, {
          method: "HEAD",
        });
        expect(head.status).toBe(200);
        expect(head.headers.get("cache-control")).toBe(policy);
        expect(await head.text()).toBe("");
      }
    }
    expect(calls).toHaveLength(0);
    const asset = origin + assets[1];
    for (const [url, method, status] of [
      [`${asset}?v=1`, "GET", 404],
      [asset, "POST", 405],
      [`${origin}/assets/index-00000000.js`, "HEAD", 404],
    ] as const) {
      const rejected = await mf.dispatchFetch(url, { method });
      expect(rejected.status).toBe(status);
      expect(rejected.headers.get("cache-control")).toBe("private, no-store");
    }
    expect((await mf.dispatchFetch(`${origin + games}?url=other`)).status).toBe(
      404,
    );
    expect(
      (await mf.dispatchFetch(origin + games, { method: "POST" })).status,
    ).toBe(405);
    expect(calls).toHaveLength(0);
    expect(
      (await mf.dispatchFetch(`${origin.replace("https:", "http:")}/`)).status,
    ).toBe(403);
    expect(
      (
        await mf.dispatchFetch(origin + games, {
          headers: { "Sec-Fetch-Site": "cross-site" },
        })
      ).status,
    ).toBe(403);
    expect(
      (await mf.dispatchFetch(`${origin}/api/games/2/players`)).status,
    ).toBe(404);
    expect(
      (await mf.dispatchFetch(`${origin}/api/games/${shift(date, 181)}`))
        .status,
    ).toBe(404);
    expect((await mf.dispatchFetch(`${origin}/about`)).status).toBe(404);
    expect(calls).toHaveLength(0);

    page.on("pageerror", (e) => errors.push(e.message));
    await page.clock.setFixedTime(new Date(`${yesterday}T03:00:00Z`));
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (teamIds.some((id) => url.href === `${upstream}teams/${id}/logo`)) {
        const headers = route.request().headers();
        expect(headers.referer).toBeUndefined();
        expect(headers["x-api-key"]).toBeUndefined();
        if (page.viewportSize()?.width === 390) return route.abort();
        return route.fulfill({
          contentType: "image/png",
          body: Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            "base64",
          ),
        });
      }
      if (url.origin === "https://thumb.wikimedia.org") {
        await expect(
          page
            .locator(".portrait")
            .getByRole("status", { name: "選手写真を読み込み中…" }),
        ).toBeVisible();
        if (page.viewportSize()?.width === 390) return route.abort();
        return route.fulfill({
          contentType: "image/png",
          body: Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            "base64",
          ),
        });
      }
      if (url.origin !== origin) return route.abort();
      const hash = route.request().headers()["x-player-name-hash"];
      const r = await current.dispatchFetch(url.href, {
        headers: hash ? { "X-Player-Name-Hash": hash } : {},
      });
      if (url.pathname.startsWith("/api/"))
        expect(r.headers.get("cache-control")).toBe("private, no-store");
      if (url.pathname.endsWith("/roster/home") && r.ok) {
        expect(r.headers.get("x-two-way-status")).toBe(
          releaseGate ? "loading" : releaseAvailable ? "matched" : "csv-503",
        );
      }
      let body = await r.text();
      if (url.pathname.endsWith("/detail") && r.ok)
        expect(JSON.parse(body).rosters.home.twoWayStatus).toBe(
          releaseGate ? "loading" : releaseAvailable ? "matched" : "csv-503",
        );
      if (
        url.pathname === games &&
        page.viewportSize()?.width === 390 &&
        r.ok
      ) {
        const schedule = JSON.parse(body);
        schedule.data[0].venue = " ";
        schedule.data[0].away.logo = null;
        body = JSON.stringify(schedule);
      }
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
    const checkRowColors = async () => {
      const mismatches = await page.evaluate(() =>
        Array.from(document.querySelectorAll("tbody tr"))
          .filter((row) => {
            const expected = row.matches(":nth-child(even)")
              ? "rgb(244, 245, 247)"
              : "rgb(255, 255, 255)";
            return Array.from(row.children).some(
              (cell) => getComputedStyle(cell).backgroundColor !== expected,
            );
          })
          .map((row) => row.textContent),
      );
      expect(mismatches).toEqual([]);
    };
    const currentTab = page.locator('nav [aria-current="page"]');
    const removed = page.getByRole("button", { name: /^(今日|更新)$/ });
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 844 });
      current = empty;
      await page.goto(origin);
      await expect(page.getByText("データ接続の準備中です")).toBeVisible();
      await fits();
      await page.getByRole("link", { name: "順位表" }).tap();
      await expect(page.locator("li")).toHaveCount(15);
      await expect(page.getByText("GSW")).toBeVisible();
      await page.getByText("イースタン").tap();
      await expect(page.getByText("BOS")).toBeVisible();
      await fits();
      await page.getByRole("link", { name: "日程・結果" }).tap();
      await page.getByLabel("前日").tap();
      await expect(page.getByLabel("日付を選択")).toHaveValue(shift(date, -2));
      await page.reload();
      await expect(page.getByLabel("日付を選択")).toHaveValue(yesterday);
      current = mf;
      await page.goto(origin);
      await page.route(`**${games}`, (route) => route.abort(), { times: 1 });
      await page.getByLabel("翌日").tap();
      await page.getByRole("button", { name: "再試行" }).tap();
      await expect(page.locator(".game")).toContainText("12:00 開始");
      await expect(page).toHaveTitle("NBAスコア");
      await expect(page.locator("body")).not.toContainText("NBAスコア");
      const main = page.getByRole("main");
      await expect(main).toHaveAccessibleName("日程・結果");
      await expect(currentTab).toHaveText("日程・結果");
      await expect(main).not.toContainText("日程・結果");
      await expect(main).not.toContainText(/\d+試合|左がホーム|取得/);
      await expect(removed).toHaveCount(0);
      await fits();
      const checkLogos = async (inset: number) => {
        const clubs = main.locator(".match .team");
        await expect(clubs).toHaveText([
          /トレイルブレイザーズ/,
          /ティンバーウルブズ/,
        ]);
        const logos = clubs.locator("img");
        if (width === 390) {
          await expect(logos).toHaveCount(1);
          await expect(logos).toHaveCSS("visibility", "hidden");
        } else {
          await expect(logos).toHaveCount(2);
          await expect
            .poll(() =>
              logos.evaluateAll((imgs) =>
                imgs.every(
                  (img) =>
                    img instanceof HTMLImageElement && img.naturalWidth > 0,
                ),
              ),
            )
            .toBe(true);
          expect(
            await logos.evaluateAll((imgs) =>
              imgs.every((img, i) => {
                const icon = img.getBoundingClientRect();
                const label = img.nextElementSibling?.getBoundingClientRect();
                return (
                  label &&
                  icon.width >= 18 &&
                  icon.width === icon.height &&
                  (i === 0
                    ? icon.right <= label.left
                    : icon.left >= label.right)
                );
              }),
            ),
          ).toBe(true);
        }
        const insets = await logos.evaluateAll((imgs) =>
          imgs.map((img, i) => {
            const card = img.closest(".game, .detail")?.getBoundingClientRect();
            const rect = img.getBoundingClientRect();
            return (
              card &&
              (i === 0 ? rect.left - card.left : card.right - rect.right)
            );
          }),
        );
        expect(insets).toEqual(width === 390 ? [inset] : [inset, inset]);
        await fits();
      };
      await checkLogos(13);
      const scheduleSize = await main
        .locator(".logo")
        .first()
        .evaluate((img) => img.getBoundingClientRect().width);
      if (width === 320) {
        // 日程取得後に DO が退避されても、リンクから試合を開けることを確認する。
        await mf.setOptions(options(true));
        expect(
          (await mf.dispatchFetch(`${origin}/api/games/2/players`)).status,
        ).toBe(404);
      }
      await page.locator(".game").tap();
      await expect(page.getByText("Sample Player")).toBeVisible();
      await expect(main.getByText(/12:00/)).toHaveCount(1);
      await expect(main).toHaveAccessibleName("試合詳細");
      await expect(currentTab).toHaveCount(0);
      expect(
        await main
          .locator(".logo")
          .first()
          .evaluate((img) => img.getBoundingClientRect().width),
      ).toBeGreaterThan(scheduleSize);
      await checkLogos(9);
      await expect(main).not.toContainText(/試合詳細|一覧へ|日本時間|選手成績/);
      await expect(main).toContainText("12:00 開始");
      const periods = main.getByRole("table", { name: "クォーター別得点" });
      await expect(periods.locator("thead th")).toHaveText([
        "",
        "1Q",
        "2Q",
        "3Q",
        "4Q",
        "合計",
      ]);
      await expect(periods.locator("tbody td:last-child")).toHaveText([
        "102",
        "100",
      ]);
      const stats = main.getByRole("table", { name: "選手成績" });
      await expect(stats.locator("thead th")).toHaveText([
        "選手",
        "POS",
        "MIN",
        "PTS",
        "AST",
        "REB",
        "FG%",
        "3P%",
        "AST/TO",
        "ORB",
        "DRB",
        "BLK",
        "STL",
      ]);
      await expect(main).not.toContainText("左がホーム");
      await expect(main.locator(".detail > p")).toHaveCount(
        width === 390 ? 1 : 2,
      );
      if (width !== 390)
        await expect(main.getByText("Arena", { exact: true })).toBeVisible();
      await expect(main).not.toContainText("REB はリバウンド");
      await expect(removed).toHaveCount(0);
      // カレンダーの一瞬の表示も検出できるよう、複数フレームにわたって日程の応答を保留する。
      let resume!: () => void;
      const pending = new Promise<void>((resolve) => {
        resume = resolve;
      });
      await page.route(
        `**${games}`,
        async (route) => {
          await pending;
          await route.fallback();
        },
        { times: 1 },
      );
      try {
        await page.reload();
        const loading = main.getByRole("status", { name: "読み込み中…" });
        const ring = loading.locator('[aria-hidden="true"]');
        await expect(ring).toBeVisible();
        await expect(ring).toHaveCSS("width", "16px");
        await expect(ring).toHaveCSS("height", "16px");
        await expect(ring).toHaveCSS("animation-name", /spin/);
        await page.emulateMedia({ reducedMotion: "reduce" });
        await expect(ring).toHaveCSS("animation-name", "none");
        await expect(loading).toBeVisible();
        await page.emulateMedia({ reducedMotion: "no-preference" });
        await expect(main).toHaveAccessibleName("試合詳細");
        await expect(main.locator(".calendar")).toHaveCount(0);
      } finally {
        resume();
      }
      await expect(
        stats.getByRole("columnheader", { name: "POS ポジション" }),
      ).toBeVisible();
      await expect(currentTab).toHaveCount(0);
      const checkNames = async (normal: string) => {
        const names = stats.getByRole("rowheader");
        await expect(
          stats.getByRole("rowheader", { name: /（先発）$/ }),
        ).toHaveCount(5);
        await expect(stats.getByRole("rowheader", { name: normal })).toHaveCSS(
          "font-weight",
          "400",
        );
        expect(
          await names.evaluateAll((cells) =>
            cells
              .filter((cell) => getComputedStyle(cell).fontWeight === "700")
              .map((cell) => cell.textContent),
          ),
        ).toEqual(
          await stats
            .getByRole("rowheader", { name: /（先発）$/ })
            .allTextContents(),
        );
        expect(
          await names.evaluateAll((cells) =>
            cells.every((cell) => cell.scrollWidth <= cell.clientWidth),
          ),
        ).toBe(true);
      };
      const added = stats.getByRole("rowheader", {
        name: "New Alexander-Washington（現ロスター・試合記録なし）",
      });
      await expect(added).toHaveText("New Alexander-Washington");
      await expect(added).toHaveCSS("color", "rgb(82, 98, 123)");
      await expect(stats.locator("tbody tr")).toHaveCount(10);
      await expect(stats.locator("tbody tr:nth-child(n+7) th")).toHaveText([
        "alex smith",
        "Alex Smith",
        "Éric Green",
        "New Alexander-Washington",
      ]);
      await expect(stats.locator("tbody tr:last-child td")).toHaveText(
        Array(12).fill("-"),
      );
      await checkNames("Alexandros Antetokounmpo（先発不明）");
      await expect(
        stats.getByRole("rowheader", { name: "Sample Player（先発）" }),
      ).toBeVisible();
      const rows = stats.locator("tbody tr");
      await expect(rows.first().locator("td")).toHaveText([
        "F",
        "5",
        "0",
        "6",
        "5",
        "0/12 | 0%",
        "0/0 | 0%",
        "6/2 | 3.0",
        "2",
        "3",
        "1",
        "0",
      ]);
      await expect(rows.nth(1).locator("td")).toHaveText([
        "—",
        "40",
        "–",
        "4",
        "–",
        "12/22 | 55%",
        "–/3 | –",
        "4/0 | –",
        "–",
        "–",
        "–",
        "–",
      ]);
      const ratios = (i: number) =>
        rows.nth(i).locator("td:nth-child(n+7):nth-child(-n+9)");
      await expect(ratios(2)).toHaveText([
        "12/12 | 100%",
        "10/10 | 100%",
        "1/3 | 0.3",
      ]);
      await expect(ratios(3)).toHaveText([
        "5/16 | 31%",
        "2/3 | 67%",
        "0/2 | 0.0",
      ]);
      await expect(ratios(4)).toHaveText(["0/0 | 0%", "–", "0/0 | –"]);
      await expect(ratios(5)).toHaveText(["–", "–", "–"]);
      for (const name of [
        "FG% 成功数／試投数と成功率",
        "3P% 成功数／試投数と成功率",
        "AST/TO アシスト数／ターンオーバー数と比率",
        "ORB オフェンスリバウンド",
        "DRB ディフェンスリバウンド",
      ]) {
        await expect(stats.getByRole("columnheader", { name })).toBeVisible();
      }
      expect(
        await stats.locator("thead th, tbody td").evaluateAll((cells) =>
          cells.every((cell) => {
            const range = document.createRange();
            range.selectNodeContents(cell);
            return (
              new Set(
                Array.from(range.getClientRects(), (rect) =>
                  Math.round(rect.top + rect.height / 2),
                ),
              ).size <= 1 && cell.scrollWidth <= cell.clientWidth
            );
          }),
        ),
      ).toBe(true);
      await checkAlignment(rows, 7);
      await fits();
      const scroll = main.getByRole("region", {
        name: "選手成績の横スクロール",
      });
      const nameCell = rows.first().getByRole("rowheader");
      const left = () =>
        nameCell.evaluate((cell) => cell.getBoundingClientRect().left);
      const start = await left();
      const last = stats.getByRole("columnheader", { name: /STL/ });
      await expect(last).not.toBeInViewport();
      const scrollToEdge = async (direction: 1 | -1) => {
        await stats.locator("thead th").first().hover();
        await expect
          .poll(async () => {
            if (browserName === "webkit") {
              // モバイル版 WebKit ではマウスホイールを使えない。
              await scroll.evaluate(
                (el, sign) => el.scrollBy(sign * 1000, 0),
                direction,
              );
            } else await page.mouse.wheel(direction * 1000, 0);
            return scroll.evaluate(
              (el, sign) =>
                sign === 1
                  ? el.scrollWidth - el.clientWidth - el.scrollLeft
                  : el.scrollLeft,
              direction,
            );
          })
          .toBeLessThan(1);
      };
      await scrollToEdge(1);
      await expect(last).toBeInViewport({ ratio: 0.95 });
      expect(await left()).toBe(start);
      await fits();
      await checkRowColors();
      const checkSpacing = async (key: string) => {
        const metrics = await rows
          .locator(`.ratio.${key}`)
          .evaluateAll((cells) => {
            const range = document.createRange();
            const sizes = cells.map((cell) => {
              const [fraction, pipe, rate] = cell.childNodes;
              range.selectNodeContents(fraction);
              const left = range.getBoundingClientRect();
              range.selectNodeContents(rate);
              const right = range.getBoundingClientRect();
              const index = pipe.textContent?.indexOf("|") ?? -1;
              range.setStart(pipe, index);
              range.setEnd(pipe, index + 1);
              const bar = range.getBoundingClientRect();
              return {
                left: bar.left - left.right,
                right: right.left - bar.right,
                width: right.width,
              };
            });
            return {
              left: Math.min(...sizes.map((s) => s.left)),
              right: Math.min(...sizes.map((s) => s.right)),
              widest: Math.max(...sizes.map((s) => s.width)),
              track:
                cells[0].lastElementChild?.getBoundingClientRect().width ?? 0,
            };
          });
        expect(metrics.left).toBeGreaterThan(2.5);
        expect(Math.abs(metrics.left - metrics.right)).toBeLessThan(0.1);
        expect(Math.abs(metrics.track - metrics.widest)).toBeLessThan(0.1);
        return metrics.track;
      };
      await checkSpacing("fg");
      await checkSpacing("three");
      const homeAt = await checkSpacing("at");
      const fgWidth = await ratios(0)
        .first()
        .evaluate((c) => c.getBoundingClientRect().width);
      await page.locator('[data-side="away"]').tap();
      await expect(rows.last().locator("td:nth-child(7)")).toHaveText(
        "1/8 | 13%",
      );
      await expect(rows.last().locator("td:nth-child(9)")).toHaveText(
        "12/1 | 12.0",
      );
      expect(
        await ratios(0)
          .first()
          .evaluate((c) => c.getBoundingClientRect().width),
      ).toBeLessThan(fgWidth);
      await checkSpacing("fg");
      expect(await checkSpacing("at")).toBeGreaterThan(homeAt);
      await expect(added).toHaveCount(0);
      await expect(page.getByRole("alert")).toHaveCount(0);
      await checkNames("Sample B（欠場）");
      await expect(
        stats.getByRole("rowheader", { name: "Bench Player（先発以外）" }),
      ).toHaveCSS("font-weight", "400");
      await expect(rows.first().locator("td")).toHaveText(Array(12).fill("-"));
      await expect(rows.first().locator("td").last()).toBeInViewport();
      await scrollToEdge(-1);
      await expect(rows.first().locator("td").first()).toBeInViewport();
      await scroll.press("ArrowRight");
      await expect
        .poll(() => scroll.evaluate((e) => e.scrollLeft))
        .toBeGreaterThan(0);
      await fits();
      await checkRowColors();
      await page.goBack();
      await expect(main).toHaveAccessibleName("日程・結果");
      await expect(currentTab).toHaveText("日程・結果");
      await expect(page.locator(".game")).toContainText("12:00 開始");
      await expect(page.getByLabel("日付を選択")).toHaveValue(date);
      await page.getByRole("link", { name: "順位表" }).tap();
      await expect(page.locator(".rank tbody tr")).toHaveCount(15);
      await page.reload();
      await expect(main).toHaveAccessibleName("順位表");
      await expect(currentTab).toHaveText("順位表");
      const rankLogos = main.locator(".rank-team img");
      await expect(rankLogos).toHaveCount(15);
      await expect(main.locator(".rank-team").first()).toHaveCSS(
        "column-gap",
        "6px",
      );
      await expect(rankLogos.first()).toHaveCSS(
        "visibility",
        width === 390 ? "hidden" : "visible",
      );
      expect(
        await rankLogos
          .first()
          .evaluate((img) => img.getBoundingClientRect().width),
      ).toBe(scheduleSize);
      await expect(removed).toHaveCount(0);
      await expect(main).not.toContainText(/順位表|差は首位|日本時間/);
      await expect(main.getByText("2026-27", { exact: true })).toBeVisible();
      await expect(main.locator("time")).toHaveText("2026-12-26 16:30 更新");
      const gap = main.getByRole("columnheader", { name: "ゲーム差" });
      await expect(gap).toBeVisible();
      expect(
        await gap.evaluate((cell) => {
          const range = document.createRange();
          range.selectNodeContents(cell);
          return range.getClientRects().length;
        }),
      ).toBe(1);
      const tabs = page.locator("[data-conf]");
      await expect(tabs).toHaveText(["ウェスタン", "イースタン"]);
      await expect(tabs.first()).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator(".rank tbody tr")).toHaveCount(15);
      await expect(page.locator(".rank tbody")).toContainText(
        "ティンバーウルブズ",
      );
      await fits();
      await checkRowColors();
      await tabs.last().tap();
      await expect(tabs.last()).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator(".rank tbody")).toContainText("セルティックス");
      await expect(rankLogos).toHaveCount(15);
      await fits();
      await checkRowColors();
      await tabs.first().tap();
      await expect(page.locator(".rank tbody")).toContainText("ウォリアーズ");
      await page.goto(`${origin}/#games/${date}/999`);
      await expect(main).toContainText("指定された試合が見つかりません");
      await expect(main.locator(".calendar")).toHaveCount(0);
      await page.getByRole("link", { name: "日程・結果" }).tap();
      await expect(page.getByLabel("日付を選択")).toHaveValue(date);
    }
    expect(calls.filter((url) => url.endsWith("/roster"))).toEqual([
      `${upstream}teams/31/roster`,
      `${upstream}teams/12/roster`,
    ]);
    expect(calls.filter((url) => url.endsWith("/2/players"))).toHaveLength(1);

    // SportAPI の呼び出し回数は、ブラウザの fetch と区別して workerd の送信時に数える。
    const cold = async () => {
      await mf.setOptions(options(true));
      calls.length = 0;
    };
    await page.setViewportSize({ width: 320, height: 844 });
    await page.clock.setFixedTime(new Date(`${date}T05:00:00Z`));
    await cold();
    await page.goto(origin);
    await expect(page.locator(".game")).toBeVisible();
    expect(calls).toEqual([upstream + datePath(0)]);
    const requests: string[] = [];
    const profileRequests: string[] = [];
    page.on("request", (r) => {
      const url = new URL(r.url());
      if (url.pathname.startsWith("/api/games/2/")) requests.push(url.pathname);
      if (url.pathname.startsWith("/api/players/"))
        profileRequests.push(url.pathname);
    });
    await page.locator(".game").tap();
    const roster = page.locator(".roster").first();
    await expect(roster).toBeVisible();
    const detailCalls = [
      datePath(0),
      "games/2/players",
      "teams/31/roster",
      "teams/12/roster",
    ].map((path) => upstream + path);
    expect(calls).toEqual(detailCalls);

    await page.locator('[data-side="away"]').tap();

    await expect(page.locator(".roster-notice")).toContainText(
      /失敗.*待って.*チーム名を再選択/,
    );
    await expect(page.locator("#stats")).toContainText("Sample B");
    await page.locator('[data-side="home"]').tap();
    await expect(roster).toBeVisible();
    expect(calls).toEqual(detailCalls);
    await page.goBack();
    await expect(page.locator(".game")).toBeVisible();
    expect(requests).toEqual(["/api/games/2/detail"]);
    await cold();
    await page.locator(".game").tap();
    await expect(roster).toBeVisible();
    expect(calls).toEqual([]);
    await page.reload();
    await expect(roster).toBeVisible();
    expect(calls).toEqual(detailCalls);
    await page.reload();
    await expect(roster).toBeVisible();
    expect(calls).toEqual(detailCalls);
    await cold();
    await page.getByRole("link", { name: "順位表" }).tap();
    await expect(page.locator(".rank tbody tr")).toHaveCount(15);
    await page.getByText("イースタン").tap();
    await expect(page.locator(".rank tbody")).toContainText("セルティックス");
    expect(calls).toEqual([`${upstream}standings/nba`]);

    for (const [offset, status, code] of [
      [3, 502, "auth"],
      [5, 502, "upstream"],
      [4, 429, "limit"],
      [6, 429, "limit"],
    ] as const) {
      const response = await mf.dispatchFetch(
        `${origin}/api/games/${shift(date, offset)}`,
      );
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ error: code });
    }
    expect(calls.some((url) => url.endsWith(datePath(6)))).toBe(false);
    await page.getByRole("link", { name: "日程・結果" }).tap();
    await page.getByLabel("日付を選択").fill(shift(date, 1));
    await expect(page.getByRole("alert")).toContainText("利用上限");
    // 名簿のリリース取得に失敗しても試合成績を表示し、起動のたびには再試行しない。
    expect(external).toHaveLength(1);
    external.length = 0;
    releaseAvailable = true;
    let resumeRelease!: () => void;
    releaseGate = new Promise<void>((resolve) => {
      resumeRelease = resolve;
    });
    requests.length = 0;
    await empty.setOptions(options(true));
    current = empty;
    calls.length = 0;
    await page.clock.setFixedTime(now);
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(origin);
      await expect(page.locator(".game")).toBeVisible();
      await expect.poll(() => external.length).toBe(2);
      await page.locator(".game").tap();
      const marked = page.locator(".two-way");
      if (width === 320) {
        // 共有 CSV の取得を待たずに試合成績とロスターを表示する。
        try {
          await expect(roster).toBeVisible();
          await expect(marked).toHaveCount(0);
          expect(requests).toEqual(["/api/games/2/detail"]);
          await page.locator('[data-side="away"]').tap();
          await page.locator('[data-side="home"]').tap();
          await expect(roster).toBeVisible();
          await expect(marked).toHaveCount(0);
        } finally {
          releaseGate = undefined;
          resumeRelease();
        }
      }
      await expect(marked).toHaveText([
        "Sample Player",
        "New Alexander-Washington",
      ]);
      await expect(marked.first()).toHaveCSS("font-weight", "700");
      await expect(marked.last()).toHaveCSS("color", "rgb(82, 98, 123)");
      await expect(marked.first()).toHaveAccessibleName(
        /現在の2-way契約、Sample Player（先発）/,
      );
      await expect(marked.last()).toHaveAccessibleName(
        /現ロスター・試合記録なし/,
      );
      expect(
        await marked.evaluateAll((cells) =>
          cells.every(
            (c) =>
              getComputedStyle(c.querySelector("button") ?? c, "::before")
                .content === '"2W"' && c.scrollWidth <= c.clientWidth,
          ),
        ),
      ).toBe(true);
      const note = page.locator("#stats + .contracts:last-child");
      await expect(note).toContainText("試合当時とは限りません");
      await expect(note).toContainText(`${japan(now).slice(0, 10)} 更新`);
      await expect(note.getByRole("link")).toHaveText([
        "SportsDataverse",
        "CC BY 4.0",
      ]);
      await fits();
      await checkRowColors();
      const table = page.locator("#stats");
      await table.evaluate((el) => {
        el.scrollLeft = el.scrollWidth;
      });
      await expect(marked.first()).toBeInViewport();
      await page.locator('[data-side="away"]').tap();
      await expect(marked).toHaveCount(0);
      await expect(page.locator(".contracts")).toHaveCount(0);
      await page.locator('[data-side="home"]').tap();
      await expect(marked).toHaveCount(2);
      await expect(note).toBeVisible();
    }
    expect(requests.filter((path) => path.endsWith("/contracts"))).toHaveLength(
      1,
    );
    expect(external).toHaveLength(2);
    expect(calls).toEqual(detailCalls);
    // アイドル後の再起動時、ホームのロスターと 2W 表示が有効な間は
    // 取得に失敗したアウェイのロスターだけを再取得する。TTL は延長しない。
    for (const minutes of [16, 24 * 60 + 1]) {
      await page.goBack();
      await expect(page.locator(".game")).toBeVisible();
      await empty.setOptions(options(true));
      calls.length = 0;
      await page.clock.setFixedTime(new Date(now.getTime() + minutes * 60000));
      await page.locator(".game").tap();
      await expect(roster).toBeVisible();
      await expect(page.locator(".two-way")).toHaveCount(
        minutes === 16 ? 2 : 0,
      );
      expect(calls).toEqual(
        minutes === 16
          ? [detailCalls[0], detailCalls[1], detailCalls[3]]
          : detailCalls,
      );
    }
    await page.clock.setFixedTime(now);
    const modal = page.getByRole("dialog");
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 700 });
      if (width !== 320) await page.reload(); // タブのキャッシュを空にし、共有メタデータは再利用する。
      const baseline = { ...queries };
      const open = page.locator('[data-player="1"]');
      const failed =
        width === 390
          ? page.waitForEvent("requestfailed", {
              predicate: (req) =>
                new URL(req.url()).hostname === "thumb.wikimedia.org",
              timeout: 5000,
            })
          : undefined;
      // プロフィールと写真用の領域が表示されるまで、メタデータの応答を保留する。
      let releaseMetadata!: () => void;
      const lookup = new Promise<void>((resolve) => {
        releaseMetadata = resolve;
      });
      await page.route(
        "**/api/players/1/media",
        async (route) => {
          await lookup;
          await route.fallback();
        },
        { times: 1 },
      );
      const profileLayout = () =>
        modal.locator(".bio b, .portrait, .seasons").evaluateAll((nodes) =>
          nodes.map((node) => {
            const { x, y, width } = node.getBoundingClientRect();
            return { x, y, width };
          }),
        );
      await open.tap();
      const initial = await (async () => {
        try {
          await expect(modal.locator(".portrait svg")).toBeVisible();
          await expect(
            modal.getByRole("status", { name: "選手写真を読み込み中…" }),
          ).toBeVisible();
          return await profileLayout();
        } finally {
          releaseMetadata();
        }
      })();
      await failed;
      await expect(modal).toHaveAccessibleName("Sample Player");
      const seasons = modal.getByRole("table", {
        name: "シーズン成績 1試合平均",
      });
      const recent = modal.getByRole("table", { name: "直近の試合" });
      const columns = [
        "MIN",
        "PTS",
        "AST",
        "REB",
        "FG%",
        "3P%",
        "FT%",
        "AST/TO",
        "ORB",
        "DRB",
        "BLK",
        "STL",
      ];
      await expect(seasons.locator("thead th")).toHaveText([
        "シーズン",
        "区分",
        "GP",
        ...columns,
      ]);
      await expect(recent.locator("thead th")).toHaveText([
        "対戦",
        "MIN",
        "PTS",
        "AST",
        "REB",
        "FG%",
        "3P%",
        "BLK",
        "STL",
      ]);
      const splits = seasons.locator("tbody tr");
      await expect(splits).toHaveCount(9);
      await expect(splits.nth(7).locator("th")).toHaveText("2018-19LAC※");
      await expect(splits.nth(7).locator("td")).toHaveText([
        "RS",
        "82",
        "26.5",
        "10.8",
        "3.3",
        "2.8",
        "47.6%",
        "36.7%",
        "80.0%",
        "–",
        "–",
        "–",
        "0.5",
        "1.2",
      ]);
      await expect(splits.last().locator("td").first()).toHaveText("PO");
      await expect(
        splits.nth(2).getByRole("cell", { name: "プレーオフ" }),
      ).toBeVisible();
      await expect(
        splits.first().getByRole("cell", { name: "レギュラーシーズン" }),
      ).toBeVisible();
      for (const [row, textColor, fill] of [
        [0, "rgb(29, 66, 138)", "rgb(239, 243, 251)"],
        [2, "rgb(156, 25, 53)", "rgb(252, 236, 240)"],
      ] as const) {
        const badge = splits.nth(row).locator("[data-stage]");
        await expect(badge).toHaveCSS("color", textColor);
        await expect(badge).toHaveCSS("background-color", fill);
      }
      await expect(splits.first().locator("td")).toHaveText([
        "RS",
        "34",
        "29.3",
        "17.2",
        "8.1",
        "4.5",
        "54.1%",
        "38.7%",
        "90.0%",
        "3.9",
        "0.0",
        "4.5",
        "0.0",
        "1.2",
      ]);
      await expect(splits.nth(2).locator("td")).toHaveText([
        "PO",
        "6",
        "29.3",
        "17.2",
        "8.1",
        "4.5",
        "100.0%",
        "–",
        "90.0%",
        "–",
        "0.0",
        "4.5",
        "0.0",
        "1.2",
      ]);
      const lines = recent.locator("tbody tr");
      await expect(lines.first().locator("th")).toContainText("12/26");
      await expect(lines.first().locator("th")).toContainText("MIN W");
      await expect(lines.first().locator("td")).toHaveText([
        "37",
        "0",
        "10",
        "4",
        "12/22 | 55%",
        "0/3 | 0%",
        "0",
        "2",
      ]);
      await expect(lines.nth(1).locator(".ratio")).toHaveText([
        "0/0 | 0%",
        "1/1 | 100%",
      ]);
      await expect(lines.nth(2).locator("td")).toHaveText(Array(8).fill("-"));
      await expect(lines.nth(3).locator("td")).toHaveText([
        "37",
        "0",
        "10",
        "4",
        "–",
        "–",
        "0",
        "2",
      ]);
      await checkAlignment(lines, 6, 7);
      await expect(modal).toContainText("#00");
      await expect(modal).toContainText("191cm");
      const bio = modal.locator(".bio");
      const credits = modal.getByRole("contentinfo", {
        name: "出典とライセンス",
      });
      await expect(bio.locator('time[datetime="1999-01-01"]')).toHaveText(
        "1999/01/01",
      );
      await expect(bio).toContainText(/（[0-9]+歳）/);
      await expect(bio).toContainText("出生地Sample City & District <X>");
      await expect(bio).toContainText("出身国USA");
      await expect(bio).toContainText("2018年 1巡目 全体11位（CHA指名）");
      await expect(
        credits
          .locator("#draft-credit")
          .getByRole("link", { name: "英語版Wikipedia寄稿者" }),
      ).toHaveAttribute(
        "href",
        /^https:\/\/en\.wikipedia\.org\/w\/index\.php\?oldid=\d+$/,
      );
      await expect(
        credits.getByRole("link", {
          name: "ドラフトデータの CC BY-SA 4.0",
          exact: true,
        }),
      ).toHaveAttribute(
        "href",
        "https://creativecommons.org/licenses/by-sa/4.0/",
      );
      expect(await bio.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
        true,
      );
      await expect(lines).toHaveCount(8);
      await expect(lines.nth(2).getByRole("rowheader")).toContainText("欠場");
      await expect(bio.getByRole("link")).toHaveCount(0);
      await expect(
        modal.locator(".profile-scroll + footer:last-child"),
      ).toHaveCount(1);
      await expect(credits.locator("#career-credit")).toContainText(
        "過年度成績は",
      );
      await expect(credits.locator("#career-credit a").first()).toHaveAttribute(
        "href",
        /^https:\/\/en\.wikipedia\.org\/w\/index\.php\?oldid=\d+$/,
      );
      await expect(
        credits.getByRole("link", { name: "過年度成績の CC BY-SA 4.0" }),
      ).toHaveAttribute(
        "href",
        "https://creativecommons.org/licenses/by-sa/4.0/",
      );
      await expect(credits.locator("#draft-credit")).toContainText(
        "ドラフト情報は英語版Wikipedia寄稿者の指名表を加工",
      );
      if (width !== 390) {
        await expect(
          bio.getByRole("img", { name: "Sample Player" }),
        ).toHaveAccessibleDescription(/画像は.*Example.*CC BY-SA 4.0/);
        await expect(bio.locator(".portrait small")).toHaveCount(0);
        await expect(credits.locator("#photo-credit")).toContainText(
          "画像はWikimedia Commonsより · Example",
        );
        await expect(
          credits.getByRole("link", { name: "Wikimedia Commons" }),
        ).toHaveAttribute(
          "href",
          "https://commons.wikimedia.org/wiki/File:Sample_Player_2025.jpg",
        );
        await expect(
          credits.getByRole("link", { name: "画像の CC BY-SA 4.0" }),
        ).toHaveAttribute(
          "href",
          "https://creativecommons.org/licenses/by-sa/4.0/",
        );
      } else {
        await expect(modal.locator("img")).toHaveCount(0);
        await expect(credits.locator("p")).toHaveCount(2);
        await expect(bio.locator(".portrait svg")).toBeVisible();
        await expect(bio.locator(".portrait small")).toHaveText("読み込み失敗");
      }
      expect(await profileLayout()).toEqual(initial);
      const slot = await bio.locator(".portrait").boundingBox();
      expect(slot?.width).toBeGreaterThan(130);
      expect(slot?.x).toBeGreaterThan(initial[0].x + initial[0].width);
      await credits.scrollIntoViewIfNeeded();
      await expect(credits).toBeInViewport({ ratio: 1 });
      await credits.getByRole("link").last().focus();
      await expect(credits.getByRole("link").last()).toBeFocused();
      expect(
        await modal.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      for (const table of [seasons, recent]) {
        const region = table.locator("..");
        await expect(region).toHaveAccessibleName(/横スクロール/);
        await region.focus();
        const layout = await table.evaluate((t) => {
          const scroll = t.parentElement;
          const pinned = [
            ...t.querySelectorAll(
              "tbody tr:first-child th, .seasons tbody tr:first-child td:nth-child(2)",
            ),
          ];
          const lastPinned = pinned.at(-1);
          const lastHeader = t.querySelector("thead th:last-child");
          if (!scroll || !lastPinned || !lastHeader)
            throw Error("Missing profile columns");
          const left = pinned.map((cell) => cell.getBoundingClientRect().left);
          scroll.scrollLeft = scroll.scrollWidth;
          const end = lastHeader.getBoundingClientRect();
          const box = scroll.getBoundingClientRect();
          return {
            scrolled: scroll.scrollLeft > 0,
            fixed: pinned.every(
              (cell, i) => cell.getBoundingClientRect().left === left[i],
            ),
            endVisible:
              end.right <= box.right &&
              end.left > lastPinned.getBoundingClientRect().right,
            overflow: [...t.querySelectorAll("th,td")]
              .filter((c) => c.scrollWidth > c.clientWidth)
              .map((c) => c.textContent),
          };
        });
        expect(layout).toEqual({
          scrolled: true,
          fixed: true,
          endVisible: true,
          overflow: [],
        });
      }
      await checkRowColors();
      await page.goBack();
      await expect(modal).toHaveCount(0);
      const added = page.locator('[data-player="100"]');
      await added.focus();
      const table = page.locator("#stats");
      await table.evaluate((el) => {
        el.scrollLeft = el.scrollWidth;
      });
      const pos = () => table.evaluate((el) => [window.scrollY, el.scrollLeft]);
      const before = await pos();
      await added.press("Enter");
      await expect(modal).toContainText("成績は未配信です");
      await expect(modal).toHaveAccessibleName("New Alexander-Washington");
      await expect(modal.locator(".portrait small")).toHaveText("No image");
      await expect(modal.locator(".bio")).toContainText(
        "2026年 1巡目 全体16位（MEM指名）",
      );
      await expect(modal.locator("img")).toHaveCount(0);
      await expect(credits.locator("p")).toHaveCount(1);
      await expect(credits).toContainText("ドラフト情報は");
      expect(queries).toEqual({
        people: baseline.people + (width === 320 ? 2 : 0),
        photos: baseline.photos + (width === 320 ? 1 : 0),
      });
      await expect(modal.locator(".bio")).not.toContainText(
        /生年月日|出生地|出身国|歳/,
      );
      expect(
        await modal.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      await page.keyboard.press("Escape");
      await expect(modal).toHaveCount(0);
      await expect(added).toBeFocused();
      expect(await pos()).toEqual(before);
      await page.locator('[data-side="away"]').tap();
      await page.locator('[data-player="3"]').focus();
      await page.locator('[data-player="3"]').tap();
      await expect(modal).toContainText("シーズン成績");
      await expect(modal.locator(".bio")).not.toContainText("ドラフト");
      await expect(credits.locator("p")).toHaveCount(2);
      await expect(credits).toContainText("過年度成績は");
      const pi = splits.getByRole("cell", { name: "プレーイン" });
      await expect(pi).toHaveText("PI");
      await expect(pi.locator("span")).toHaveCSS("color", "rgb(8, 99, 79)");
      await expect(pi.locator("span")).toHaveAccessibleDescription(/大会表/);
      await expect(
        credits.locator("#play-in-credit a").first(),
      ).toHaveAttribute(
        "href",
        "https://en.wikipedia.org/w/index.php?oldid=1393218719",
      );
      await expect(
        credits.getByRole("link", { name: "PI区分の CC BY-SA 4.0" }),
      ).toHaveAttribute(
        "href",
        "https://creativecommons.org/licenses/by-sa/4.0/",
      );
      await expect(modal.locator("img")).toHaveCount(0);
      await expect(splits.last().locator("th")).toHaveText("2017-18LAL※");
      await expect(splits.last().locator("td:nth-child(5)")).toHaveText("3.6");
      await page.goBack();
      await expect(modal).toHaveCount(0);
      await expect(page.locator('[data-side="away"]')).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      // 「進む」で同じ選手を開き直すときはプロフィールを再取得しない。
      const beforeForward = [...profileRequests];
      await page.goForward();
      await expect(pi).toHaveText("PI");
      await page.goBack();
      await expect(modal).toHaveCount(0);
      await expect(page.locator('[data-player="3"]')).toBeFocused();
      expect(profileRequests).toEqual(beforeForward);
      await page.locator('[data-side="home"]').tap();
    }
    await page.locator('[data-player="2"]').tap();
    await expect(modal.getByRole("alert")).toContainText(
      "データを取得できませんでした",
    );
    await modal.getByRole("button", { name: "閉じる" }).tap();
    await expect(modal).toHaveCount(0);
    expect(
      calls.filter((url) => url.startsWith(`${upstream}players/`)),
    ).toEqual([1, 100, 3, 2].map((n) => `${upstream}players/${n}?stage=all`));

    // 試合を開いたまま操作しない時間を設け、共有 DO を再起動する。
    await page.reload();
    await expect(roster).toBeVisible();
    await page.clock.setFixedTime(new Date(now.getTime() + 7200000));
    for (const [team, id, expected] of [
      ["away", 3, "シーズン成績"],
      ["home", 100, "成績は未配信です"],
    ] as const) {
      const tab = page.locator(`[data-side="${team}"]`);
      await tab.tap();
      const player = page.locator(`[data-player="${id}"]`);
      await player.focus();
      await empty.setOptions(options(true));
      calls.length = 0;
      await player.tap();
      await expect(modal).toContainText(expected);
      await page.goBack();
      await expect(player).toBeFocused();
      await expect(tab).toHaveAttribute("aria-pressed", "true");
      await player.tap();
      await expect(modal).toContainText(expected);
      await page.goBack();
      await expect(modal).toHaveCount(0);
      expect(calls).toEqual([`${upstream}players/${id}?stage=all`]);
    }
    await page.clock.setFixedTime(now);
    // 名簿が保存禁止でも、試合記録の照合は再起動後も利用できる。
    transientRoster = true;
    await empty.setOptions(options(true));
    await page.reload();
    await expect(roster).toBeVisible();
    await empty.setOptions(options(true));
    calls.length = 0;
    await page.locator('[data-player="1"]').tap();
    await expect(modal).toContainText("シーズン成績");
    await expect(modal.locator(".portrait img")).toBeVisible();
    await expect(modal.locator(".portrait small")).toHaveCount(0);
    expect(calls).toEqual([`${upstream}players/1?stage=all`]);
    await page.goBack();
    await expect(modal).toHaveCount(0);
    transientRoster = false;

    // 同じ選手を連続で開いても履歴は1件。照合が続けて失敗しても再帰しない。
    await page.reload();
    await expect(roster).toBeVisible();
    const firstPlayer = page.locator('[data-player="1"]');
    const denyPlayer = "**/api/players/1";
    await page.route(
      denyPlayer,
      (route) => route.fulfill({ status: 404, json: { error: "player" } }),
      { times: 2 },
    );
    calls.length = requests.length = profileRequests.length = 0;
    await firstPlayer.evaluate((el: HTMLButtonElement) => {
      el.click();
      el.click();
    });
    await expect(modal).toContainText("選手を確認できません");
    expect(requests).toEqual(["/api/games/2/players"]);
    expect(profileRequests).toEqual(["/api/players/1", "/api/players/1"]);
    expect(calls).toEqual([]);
    await page.goBack();
    await expect(modal).toHaveCount(0);

    // 照合中に閉じたら、遅れて返った掲載元からプロフィールを再取得しない。
    await page.route(
      denyPlayer,
      (route) => route.fulfill({ status: 404, json: { error: "player" } }),
      { times: 1 },
    );
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    await page.route(
      "**/api/games/2/players",
      async (route) => {
        await gate;
        await route.fulfill({
          json: { data: { home: [{ id: 1, name: "Sample Player" }] } },
        });
      },
      { times: 1 },
    );
    const pending = page.waitForRequest("**/api/games/2/players");
    await firstPlayer.tap();
    await pending;
    await modal.getByRole("button", { name: "閉じる" }).tap();
    await expect(modal).toHaveCount(0);
    resume();

    // 429 で自動復旧せず、待機中の再試行も抑える。
    await page.route(
      denyPlayer,
      (route) =>
        route.fulfill({
          status: 429,
          headers: { "Retry-After": "60" },
        }),
      { times: 1 },
    );
    await firstPlayer.tap();
    await expect(modal.getByRole("button", { name: "再試行" })).toBeDisabled();
    expect(profileRequests).toHaveLength(4);
    expect(requests).toHaveLength(2);
    expect(calls).toEqual([]);
    await page.goBack();
    await expect(modal).toHaveCount(0);

    // 照合済みの ID でも、氏名ハッシュなしではキャッシュも上流も利用しない。
    const unsigned = await current.dispatchFetch(`${origin}/api/players/1`);
    expect(unsigned.status).toBe(404);
    expect(await unsigned.json()).toEqual({ error: "changed" });
    expect(calls).toEqual([]);

    await page.reload();
    await expect(roster).toBeVisible();
    for (const [team, id, source, expected] of [
      ["away", 3, "games/2/players", "シーズン成績"],
      ["home", 100, "teams/31/roster", "成績は未配信です"],
      ["home", 103, "teams/31/roster", "選手を確認できません"],
    ] as const) {
      await page.setViewportSize({
        width: team === "away" ? 320 : 390,
        height: 420,
      });
      const tab = page.locator(`[data-side="${team}"]`);
      await tab.tap();
      const player = page.locator(`[data-player="${id}"]`);
      await player.focus();
      await player.evaluate((el) => el.scrollIntoView({ block: "center" }));
      const stats = page.locator("#stats");
      await stats.evaluate((el) => {
        el.scrollLeft = el.scrollWidth;
      });
      const position = () => stats.evaluate((el) => [scrollY, el.scrollLeft]);
      const before = await position();
      expect(before[0]).toBeGreaterThan(0);
      expect(before[1]).toBeGreaterThan(0);
      rosterChanged = id === 103;
      // 照合情報のない別のテスト用 DO で、現行画面が一度だけ自動復旧することを確認する。
      await empty.dispose();
      empty = new Miniflare(options(true));
      current = empty;
      calls.length = 0;
      const response = page.waitForResponse((r) =>
        r.url().endsWith(`/players/${id}`),
      );
      await player.tap();
      const denied = await response;
      expect(denied.status()).toBe(404);
      expect(await denied.json()).toEqual({ error: "player" });
      await expect(modal).toContainText(expected);
      const paths = [datePath(0), source];
      if (!rosterChanged) paths.push(`players/${id}?stage=all`);
      expect(calls).toEqual(paths.map((path) => upstream + path));
      await page.goBack();
      await expect(modal).toHaveCount(0);
      await expect(tab).toHaveAttribute("aria-pressed", "true");
      await expect(player).toBeFocused();
      expect(await position()).toEqual(before);
    }
    // 相手チームの ID がなくても、自チームのロスターは表示する。
    missingAway = true;
    const attempts: string[] = [];
    await page.route("**/api/games/2/detail", async (route) => {
      const r = await current.dispatchFetch(route.request().url());
      const json = (await r.json()) as { rosters: Record<string, unknown> };
      expect(json.rosters.away).toBeUndefined();
      attempts.push("home");
      json.rosters.home = { error: "limit", retryAfter: 120 };
      await route.fulfill({ json });
    });
    await page.route("**/api/games/2/roster/*", (route) => {
      attempts.push(route.request().url().split("/").pop() ?? "");
      return route.fallback();
    });
    rosterChanged = false;
    await empty.setOptions(options(true));
    calls.length = 0;
    await page.goto(origin);
    await page.locator(".game").tap();
    const notice = page.locator(".roster-notice");
    const homeTab = page.locator('[data-side="home"]');
    const awayTab = page.locator('[data-side="away"]');
    await expect(notice).toContainText(/上限.*後で.*チーム名を再選択/);
    await expect(page.locator('[data-player="1"]')).toBeVisible();
    await awayTab.tap();
    await expect(notice).toHaveCount(0);
    await expect(page.locator("#stats")).toContainText("Sample B");
    await page.clock.setFixedTime(new Date(now.getTime() + 119000));
    await homeTab.tap();
    await expect(notice).toBeVisible();
    await page.clock.setFixedTime(new Date(now.getTime() + 121000));
    expect(attempts).toEqual(["home"]);
    await homeTab.tap();
    await expect(roster).toBeVisible();
    await expect(page.locator(".two-way")).toHaveCount(2);
    await expect(notice).toHaveCount(0);
    await awayTab.tap();
    await homeTab.tap();
    await expect(roster).toBeVisible();
    expect(attempts).toEqual(["home", "home"]);
    expect(calls).toEqual(detailCalls.slice(0, 3));
    expect(errors).toEqual([]);
    writeFileSync("bundle/tested.sha256", `${digest}\n`);
    console.log("workerd SHA-256", digest);
  } finally {
    await Promise.all([mf.dispose(), empty.dispose()]);
  }
});

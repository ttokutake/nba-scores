import assert from "node:assert/strict";
import { test } from "vitest";
import checks from "../data/playoff-checks.json" with { type: "json" };
import { profile, teamIds } from "../server/adapter.ts";
import { verifiedPlayIns } from "../server/play-in.ts";
import { Portraits } from "../server/portraits.ts";
import { addHistory } from "../src/career.ts";

const curry = { qid: "Q352159", nba: "201939" };
function split(season: string, games: number, points: number) {
  // Synthetic counting stats. The comparison line below uses only the Wikipedia projection.
  const totals = { pts: points, reb: 2, ast: 1, stl: 0, blk: 0 };
  return {
    season,
    games,
    stage: "playoffs",
    league: { slug: "nba" },
    team: { id: teamIds.GSW },
    totals,
    pts: points / games,
    reb: 2 / games,
    ast: 1 / games,
    stl: 0,
    blk: 0,
  };
}
const make = (...seasons: unknown[]) =>
  profile(
    {
      success: true,
      data: { name: "Test Player", id: 1, birth_date: "1990-04-23", seasons },
    },
    1,
  );
const pi = split("2024-25", 1, 37);
const [gp, ...values] = checks.Q352159.lines["2024-25/GSW"];
const projected = values.map((v) => Math.round(v * gp));
const [pts, reb, ast, stl, blk] = projected;
const po = {
  ...split(pi.season, gp, pts),
  totals: { pts, reb, ast, stl, blk },
  pts: pts / gp,
  reb: reb / gp,
  ast: ast / gp,
  stl: stl / gp,
  blk: blk / gp,
};

test("PI eliminations are independent of the current team, draft, photo and history", async () => {
  const p = make(
    split("2023-24", 1, 22),
    po,
    pi,
    split("2025-26", 2, 52),
    { ...pi, stage: "regular", team: { id: teamIds.HOU } },
    split("2021-22", 1, 5),
  );
  const before = structuredClone(p);
  const result = verifiedPlayIns(p, curry);
  assert.deepEqual(result?.refs, [p.seasons[2].splitRef]);
  assert.equal(result?.revision, checks.Q352159.revision);
  assert.deepEqual(
    p.seasons.map((r) => [r.season, r.stage, r.pts, !!r.playIn]),
    [
      ["2025-26", "playoffs", 26, true],
      ["2024-25", "playoffs", pts / gp, false],
      ["2024-25", "playoffs", 37, false],
      ["2024-25", "regular", 37, false],
      ["2023-24", "playoffs", 22, true],
      ["2021-22", "playoffs", 5, false],
    ],
  );
  const all = await addHistory(curry, p.seasons);
  assert.ok(all);
  assert.ok(all.seasons.some((r) => r.historical));
  assert.ok(
    all.seasons
      .filter((r) => r.historical)
      .every((r) => !r.playIn && !r.splitRef),
  );
  assert.deepEqual(p, before);
  const swapped = make(pi, po);
  assert.deepEqual(verifiedPlayIns(swapped, curry)?.refs, [
    swapped.seasons[0].splitRef,
  ]);
  assert.notEqual(p.seasons[2].splitRef, swapped.seasons[0].splitRef);
});

test("single PO, equal GP, duplicates, inconsistent or missing rows and unknown teams stay unchanged", () => {
  const eliminated = split("2023-24", 1, 0);
  assert.equal(make(eliminated).seasons[0].playIn, true);
  for (const sample of [
    [pi],
    [po],
    [pi, { ...pi, pts: 0, totals: { ...pi.totals, pts: 0 } }],
    [pi, po, po],
    [split("2025-26", 2, 5), split("2025-26", 2, 8)].map((r) => ({
      ...r,
      team: { id: teamIds.ORL },
    })),
    [split("2025-26", 2, 5)].map((r) => ({ ...r, team: { id: teamIds.ORL } })),
    [pi, { ...po, team: { id: teamIds.LAL } }],
    [pi, { ...po, ast: null }],
    [pi, { ...po, totals: { ...po.totals, reb: reb + 1 } }],
    [
      pi,
      { ...po, reb: (reb + 1) / gp, totals: { ...po.totals, reb: reb + 1 } },
    ],
    [{ ...eliminated, team: null }],
    [{ ...eliminated, stage: "unknown" }],
    [{ ...eliminated, totals: undefined }],
    [{ ...eliminated, stl: null }],
    [eliminated, eliminated],
    [split("2023-24", 2, 8)],
    [split("2026-27", 1, 5)],
  ]) {
    const p = make(...sample);
    assert.equal(verifiedPlayIns(p, curry), undefined);
    assert.ok(p.seasons.every((r) => !r.playIn));
  }
  for (const person of [
    { ...curry, nba: "1" },
    { ...curry, qid: "Q1" },
  ])
    assert.equal(verifiedPlayIns(make(pi, po), person), undefined);
});

test("a split needs one verified person, matching birth date and NBA ID in the existing media lookup", async () => {
  const p = make(pi, po);
  for (const mode of ["ok", "missing", "different", "duplicate", "other id"]) {
    const claim = (value: unknown) => [
      { rank: "normal", mainsnak: { datavalue: { value } } },
    ];
    const person = {
      sitelinks: { enwiki: { title: p.name } },
      claims: {
        P31: claim({ id: "Q5" }),
        P106: claim({ id: "Q3665646" }),
        P3647: claim(mode === "other id" ? "1" : curry.nba),
        P569:
          mode === "missing"
            ? []
            : claim({
                precision: 11,
                time:
                  mode === "different"
                    ? "+1991-04-23T00:00:00Z"
                    : "+1990-04-23T00:00:00Z",
              }),
      },
    };
    let calls = 0;
    const store = new Portraits();
    const get = () =>
      store.get(p, Date.now() + 60000, async () => {
        calls++;
        return Response.json(
          {
            entities: {
              Q352159: person,
              ...(mode === "duplicate" ? { Q2: person } : {}),
            },
          },
          { headers: { "Cache-Control": "public, max-age=60" } },
        );
      });
    const a = await get();
    await get();
    assert.equal(calls, 1);
    assert.deepEqual(
      a?.data.playIn?.refs,
      mode === "ok" ? [p.seasons[0].splitRef] : undefined,
    );
  }
});

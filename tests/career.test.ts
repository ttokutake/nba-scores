import assert from "node:assert/strict";
import { test } from "vitest";
import ids from "../data/career/ids.json" with { type: "json" };
import { profile } from "../server/adapter.ts";
import { addHistory } from "../src/career.ts";

const sga = { qid: "Q32860369", nba: "1628983" };
test("regulation, playoff and trade rows keep their own years and teams", async () => {
  const sample = await addHistory(sga, []);
  assert.ok(sample?.revision);
  const regular = sample.seasons.filter((r) => r.stage === "regular");
  assert.deepEqual(
    regular.map((r) => [r.season, r.pts]),
    [
      ["2021-22", 24.5],
      ["2020-21", 23.7],
      ["2019-20", 19],
      ["2018-19", 10.8],
    ],
  );
  const r = regular[3];
  assert.deepEqual(
    [r.team, r.games, r.fg, r.astTo, r.oreb, r.dreb],
    ["LAC", 82, 47.6, null, null, null],
  );
  assert.ok(
    sample.seasons.some(
      (r) => r.season === "2018-19" && r.stage === "playoffs" && r.pts === 13.7,
    ),
  );
  const caruso = await addHistory({ qid: "Q27662581", nba: "1627936" }, []);
  assert.ok(
    caruso?.seasons.some(
      (r) =>
        r.season === "2017-18" &&
        r.team === "LAL" &&
        r.games === 37 &&
        r.pts === 3.6,
    ),
  );
  const harden = await addHistory({ qid: "Q136678", nba: "201935" }, []);
  assert.deepEqual(
    harden?.seasons
      .filter((r) => r.season === "2021-22" && r.stage === "regular")
      .map((r) => [r.team, r.games, r.pts]),
    [
      ["BKN", 44, 22.5],
      ["PHI", 21, 21],
    ],
  );
});
test("any supplied team or stage shields the entire season, including nulls and zero", async () => {
  const seasons = [
    { season: "2026-27", stage: "regular", pts: 31.4 },
    { season: "2021-22", stage: "playoffs", pts: 0 },
    { season: "2020-21", stage: "play-in", pts: null },
    { season: "2018-19", stage: "regular", pts: 14 },
    { season: "2018-19", stage: "playoffs", pts: 17 },
  ].map((x) => ({ ...x, team: { id: 15 }, league: { slug: "nba" } }));
  const source = profile(
    { success: true, data: { id: 1, name: "Example", seasons } },
    1,
  ).seasons;
  const copy = structuredClone(source);
  const combined = await addHistory(sga, source);
  assert.deepEqual(source, copy);
  assert.deepEqual(
    combined?.seasons.filter((r) => !r.historical),
    copy,
  );
  assert.deepEqual(
    combined?.seasons.filter((r) => r.historical).map((r) => r.season),
    ["2019-20", "2019-20"],
  );
  assert.equal(await addHistory({ ...sga, nba: "123" }, []), undefined);
  assert.equal(await addHistory({ ...sga, qid: "Q0" }, []), undefined);
});
test("every indexed player has a unique id and distinct historical rows", async () => {
  const seen = new Set();
  let zeros = 0,
    missing = 0;
  for (const [qid, nba] of Object.entries(ids)) {
    assert.match(qid, /^Q[1-9]\d*$/);
    assert.match(nba, /^[1-9]\d*$/);
    assert.ok(!seen.has(nba));
    seen.add(nba);
    const history = await addHistory({ qid, nba }, []);
    assert.ok(
      history && Number.isSafeInteger(history.revision) && history.revision > 0,
    );
    const keys = new Set();
    for (const row of history.seasons) {
      const key = [row.season, row.stage, row.team].join("/");
      assert.ok(!keys.has(key));
      keys.add(key);
      assert.ok(row.season < "2022-23" && row.games && row.games > 0);
      for (const v of [row.fg, row.three, row.ft]) {
        if (v === 0) zeros++;
        if (v === null) missing++;
        assert.ok(v === null || (v >= 0 && v <= 100));
      }
    }
  }
  assert.ok(zeros > 0 && missing > 0);
});

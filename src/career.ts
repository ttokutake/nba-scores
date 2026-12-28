import ids from "../data/career/ids.json" with { type: "json" };
import type { Profile } from "./model.ts";

type Supplied = Profile["seasons"][number];
export type SeasonLine = Omit<Supplied, "team"> & {
  team: string | null;
  historical?: boolean;
};

type Value = number | null;
type Row = [
  year: number,
  stage: "RS" | "PO",
  team: string,
  games: number,
  min: Value,
  pts: Value,
  ast: Value,
  reb: Value,
  fg: Value,
  three: Value,
  ft: Value,
  blk: Value,
  stl: Value,
];
type Group = Record<string, [number, Row[]]>;
const players: Record<string, string> = ids;
const groups = import.meta.glob<Group>("../data/career/career-*.json", {
  import: "default",
});

// A season is indivisible. Even a single provider row (any stage or team)
// takes precedence over every row for that season in the offline index.
export async function addHistory(
  person: { qid: string; nba: string },
  supplied: Supplied[],
) {
  const { qid, nba } = person;
  if (!Object.hasOwn(players, qid) || players[qid] !== nba) return;
  const group = await groups[`../data/career/career-${qid.slice(-1)}.json`]();
  const record = group[qid];
  if (!record) return;
  const [revision, rows] = record;
  const existing = new Set(supplied.map((r) => r.season));
  const seasons: SeasonLine[] = [...supplied];
  for (const [
    year,
    stage,
    team,
    games,
    min,
    pts,
    ast,
    reb,
    fg,
    three,
    ft,
    blk,
    stl,
  ] of rows) {
    const season = `${year}-${String(year + 1).slice(-2)}`;
    if (year >= 2022 || existing.has(season)) continue;
    seasons.push({
      season,
      stage: stage === "RS" ? "regular" : "playoffs",
      team,
      games,
      min,
      pts,
      ast,
      reb,
      fg,
      three,
      ft,
      blk,
      stl,
      astTo: null,
      oreb: null,
      dreb: null,
      historical: true,
    });
  }
  if (seasons.length === supplied.length) return;
  return {
    revision,
    seasons: seasons.sort((a, b) => b.season.localeCompare(a.season)),
  };
}

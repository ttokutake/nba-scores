import brackets from "../data/play-in.json" with { type: "json" };
import checks from "../data/playoff-checks.json" with { type: "json" };
import type { Profile } from "../src/model.ts";

type Row = Profile["seasons"][number];
type Teams = Record<string, number>;
const years: Record<string, { out: Teams; advanced: Teams }> = brackets;
const players: Record<
  string,
  { nba: string; revision: number; lines: Record<string, number[]> }
> = checks;
const fields = ["pts", "reb", "ast", "stl", "blk"] as const;

// An incomplete or inconsistent split is never evidence of a play-in appearance.
export function hasConsistentTotals(row: Record<string, unknown>) {
  const gp = row.games;
  const totals = row.totals as Record<string, unknown> | undefined;
  if (typeof gp !== "number" || !Number.isInteger(gp) || gp < 1 || gp > 28)
    return false;
  return fields.every((k) => {
    const n = totals?.[k],
      avg = row[k];
    if (
      typeof n !== "number" ||
      !Number.isSafeInteger(n) ||
      n < 0 ||
      typeof avg !== "number" ||
      avg < 0
    )
      return false;
    return gp <= 2
      ? avg === n / gp
      : Math.round(avg * 10) === Math.round((n * 10) / gp);
  });
}

// Inspect all supplied splits before marking any row. Regular season trades
// are irrelevant. Multiple postseason teams and duplicate rows fail closed.
export function markPlayIns(rows: Row[], valid: Set<Row>) {
  for (const [year, bracket] of Object.entries(years)) {
    const group = rows.filter(
      (r) => r.season === year && r.stage === "playoffs",
    );
    const team = group[0]?.team;
    if (!team || !group.every((r) => r.team === team && valid.has(r))) continue;
    if (group.length === 1 && Number(group[0].games) <= bracket.out[team]) {
      group[0].playIn = true;
      continue;
    }
    const limit = bracket.advanced[team];
    if (!limit || group.length !== 2) continue;
    const short = group.filter((r) => Number(r.games) <= limit);
    // The reference binds the later identity lookup to this profile snapshot.
    if (short.length === 1) short[0].splitRef = crypto.randomUUID();
  }
}

// The other split must match an explicit, independently sourced PO row.
export function verifiedPlayIns(
  profile: Profile,
  person: { qid: string; nba: string },
) {
  if (!Object.hasOwn(players, person.qid)) return;
  const { nba, revision, lines } = players[person.qid];
  if (nba !== person.nba) return;
  const refs: string[] = [];
  for (const row of profile.seasons) {
    if (!row.splitRef) continue;
    const expected = lines[`${row.season}/${row.team}`];
    const po = profile.seasons.find(
      (r) =>
        r !== row &&
        r.stage === "playoffs" &&
        r.season === row.season &&
        r.team === row.team,
    );
    if (
      expected &&
      po &&
      po.games === expected[0] &&
      fields.every(
        (k, i) =>
          po[k] !== null &&
          Math.round(po[k] * 10) === Math.round(expected[i + 1] * 10),
      )
    )
      refs.push(row.splitRef);
  }
  return refs.length ? { refs, revision } : undefined;
}

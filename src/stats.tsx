import type { CSSProperties } from "react";
import type { SeasonLine } from "./career.ts";
import type { GameLine } from "./model.ts";
export const stat = (v: number | null | undefined) => v ?? "–";
function combinedStat(a: number | null, b: number | null, percent = false) {
  if (a == null && b == null) return null;
  let result = "–";
  if (a != null && b != null && b > 0) {
    result = percent
      ? `${Math.round((a * 100) / b)}%`
      : (Math.round((a * 10) / b) / 10).toFixed(1);
  } else if (percent && a === 0 && b === 0) {
    result = "0%";
  }
  return { fraction: `${stat(a)}/${stat(b)}`, result };
}
const boxKeys = ["fg", "three", "at"] as const;
const recentKeys = ["fg", "three"] as const;
function ratio(p: GameLine, key: (typeof boxKeys)[number]) {
  if (key === "fg") return combinedStat(p.fgm, p.fga, true);
  if (key === "three") return combinedStat(p.tpm, p.tpa, true);
  return combinedStat(p.ast, p.tov);
}
export function ratioStyle(players: GameLine[], recent = false): CSSProperties {
  const style: Record<string, string> = {};
  const keys = recent ? recentKeys : boxKeys;
  const rows = players.filter((p) => !p.dnp);
  for (const key of keys) {
    let fraction = "";
    let result = "–";
    for (const row of rows) {
      const value = ratio(row, key);
      if (!value) continue;
      if (
        value.fraction.length > fraction.length ||
        (value.fraction.length === fraction.length && fraction.includes("–"))
      ) {
        fraction = value.fraction;
      }
      if (value.result.length > result.length) result = value.result;
    }
    const digits = result.split(/[.%]/)[0].length;
    const count = Math.max(2, fraction.length - 1) + digits;
    // Keep both tracks as wide as the longest values on the selected team.
    if (!recent) style[`--${key}-fraction`] = `"${fraction}"`;
    if (key === "at") {
      style["--at-sample"] = `"${result}"`;
      const spacing = result === "–" ? 1.8 : 2.7;
      style["--at-width"] = `max(52px, ${count}ch + ${spacing}em)`;
    } else {
      style[`--${key}-sample`] = `"${"0".repeat(digits)}%"`;
      style[`--${key}-width`] = `calc(${count}ch + 2.8em)`;
    }
  }
  return style;
}
export function StatHeaders({
  view = "game",
}: {
  view?: "game" | "season" | "recent";
}) {
  const season = view === "season";
  const shooting = season ? "成功率" : "成功数／試投数と成功率";
  return (
    <>
      <th>MIN</th>
      <th>PTS</th>
      <th>AST</th>
      <th>REB</th>
      <th aria-label={`FG% ${shooting}`}>FG%</th>
      <th aria-label={`3P% ${shooting}`}>3P%</th>
      {season && <th aria-label="FT% フリースロー成功率">FT%</th>}
      {view !== "recent" && (
        <>
          <th
            aria-label={`AST/TO ${season ? "アシストとターンオーバーの比率" : "アシスト数／ターンオーバー数と比率"}`}
          >
            AST/TO
          </th>
          <th aria-label="ORB オフェンスリバウンド">ORB</th>
          <th aria-label="DRB ディフェンスリバウンド">DRB</th>
        </>
      )}
      <th aria-label="BLK ブロック">BLK</th>
      <th aria-label="STL スティール">STL</th>
    </>
  );
}
export function GameColumns({ recent = false }: { recent?: boolean }) {
  return (
    <colgroup>
      <col span={recent ? 5 : 6} />
      <col className="fg" />
      <col className="three" />
      {!recent && <col className="at" />}
      <col span={recent ? 2 : 4} />
    </colgroup>
  );
}
export function GameCells({
  row: r,
  recent = false,
}: {
  row: GameLine;
  recent?: boolean;
}) {
  const keys = recent ? recentKeys : boxKeys;
  const cell = (v: number | null) => (r.dnp ? "-" : stat(v));
  return (
    <>
      <td>{cell(r.min)}</td>
      <td>{cell(r.pts)}</td>
      <td>{cell(r.ast)}</td>
      <td>{cell(r.reb)}</td>
      {keys.map((key) => {
        const v = ratio(r, key);
        return (
          <td key={key}>
            {r.dnp ? (
              "-"
            ) : v ? (
              <span className={`ratio ${key}`}>
                <span>{v.fraction}</span> | <span>{v.result}</span>
              </span>
            ) : (
              "–"
            )}
          </td>
        );
      })}
      {!recent && (
        <>
          <td>{cell(r.oreb)}</td>
          <td>{cell(r.dreb)}</td>
        </>
      )}
      <td>{cell(r.blk)}</td>
      <td>{cell(r.stl)}</td>
    </>
  );
}
function SeasonRow({ row: r }: { row: SeasonLine }) {
  const stages: Record<string, [string, string]> = {
    regular: ["RS", "レギュラーシーズン"],
    playoffs: ["PO", "プレーオフ"],
    preseason: ["PRE", "プレシーズン"],
  };
  const [stage, label] = r.playIn
    ? ["PI", "プレーイン"]
    : Object.hasOwn(stages, r.stage)
      ? stages[r.stage]
      : ["–", "区分不明"];
  const decimal = (n: number | null) =>
    n == null ? "–" : (Math.round(n * 10) / 10).toFixed(1);
  const pct = (n: number | null) => (n == null ? "–" : `${decimal(n)}%`);
  const cells = [
    stat(r.games),
    ...[r.min, r.pts, r.ast, r.reb].map(decimal),
    pct(r.fg),
    pct(r.three),
    pct(r.ft),
    decimal(r.astTo),
    ...[r.oreb, r.dreb, r.blk, r.stl].map(decimal),
  ];
  return (
    <tr>
      <th scope="row">
        {r.season}
        {r.team && (
          <small>
            {r.team}
            {r.historical && <span aria-describedby="career-credit">※</span>}
          </small>
        )}
      </th>
      <td aria-label={label}>
        <span
          data-stage={stage}
          aria-describedby={r.playIn ? "play-in-credit" : undefined}
        >
          {stage}
        </span>
      </td>
      {cells.map((value, column) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: Stat columns have fixed positions.
        <td key={column}>{value}</td>
      ))}
    </tr>
  );
}
export function Seasons({ rows }: { rows: SeasonLine[] }) {
  if (!rows.length) return null;
  return (
    <>
      <h2>
        シーズン成績 <small>1試合平均</small>
      </h2>
      <section
        className="profile-scroll"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: Arrow keys scroll this table.
        tabIndex={0}
        aria-label="シーズン成績の横スクロール"
      >
        <table className="seasons" aria-label="シーズン成績 1試合平均">
          <thead>
            <tr>
              <th>シーズン</th>
              <th>区分</th>
              <th aria-label="GP 出場試合数">GP</th>
              <StatHeaders view="season" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: Provider splits can share a stage and team. Rows are read-only.
              <SeasonRow key={i} row={row} />
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

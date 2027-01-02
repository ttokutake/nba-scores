import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";
import { fetchWiki, tableReader, teamCodes } from "./wiki.ts";

const {
  values: { fetch: download, replay, playoffs },
  positionals: [cache, output],
} = parseArgs({
  allowPositionals: true,
  options: {
    fetch: { type: "boolean" },
    replay: { type: "string" },
    playoffs: { type: "string" },
  },
});
if (!cache || !output) throw Error("保存先と出力先が必要です");
const source = playoffs ?? replay;
const read = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8"));
const write = (path: string, value: unknown) =>
  writeFileSync(path, `${JSON.stringify(value)}\n`);
const revisions = new Map<string, number>();
const sources: Record<string, [string, string]> = {};
if (source) {
  const ids: Record<string, string> = read(join(source, "ids.json"));
  const names: Record<string, string> = read(join(source, "qualified.json"));
  for (const file of readdirSync(source)
    .filter((f) => /^career-\d\.json$/.test(f))
    .sort()) {
    const group: Record<string, [number, unknown]> = read(join(source, file));
    for (const [qid, [revision]] of Object.entries(group)) {
      if (revisions.has(qid) || !ids[qid])
        throw Error(`出典IDが不正です ${qid}`);
      revisions.set(qid, revision);
      sources[qid] = [ids[qid], names[qid] ?? ""];
    }
  }
  if (revisions.size !== Object.keys(ids).length) throw Error("出典の不足");
} else Object.assign(sources, read(join(cache, "sources.json")));

const teams = teamCodes(
  "Atlanta|Boston|Brooklyn|Charlotte|Chicago|Cleveland|Dallas|Denver|Detroit|Golden State|Houston|Indiana|L.A. Clippers|L.A. Lakers|Memphis|Miami|Milwaukee|Minnesota|New Orleans|New York|Oklahoma City|Orlando|Philadelphia|Phoenix|Portland|Sacramento|San Antonio|Toronto|Utah|Washington|Seattle|New Jersey|New Orleans/Oklahoma City",
  "ATL BOS BKN CHA CHI CLE DAL DEN DET GSW HOU IND LAC LAL MEM MIA MIL MIN NOP NYK OKC ORL PHI PHX POR SAC SAS TOR UTA WSH SEA NJN NOK",
);
// 保存済みの索引では整数値の平均にも小数部を付ける。
const { rawJSON } = JSON as JSON & { rawJSON: (n: string) => object };
function stat(value: string, percent = false) {
  if (["", "–", "—", "-"].includes(value)) return null;
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value))
    throw Error(`数値が不正です ${value}`);
  const n = Number(value);
  if (percent && n > 1) {
    console.error("不正な成功率を除外しました", value);
    return null;
  }
  if (n > 100) throw Error("成績の上限超過");
  const result = percent ? Number((n * 100).toFixed(1)) : n;
  return Number.isInteger(result) ? rawJSON(result.toFixed(1)) : result;
}
type Line = [number, "RS" | "PO", string, number, ...ReturnType<typeof stat>[]];
const header = "Year Team GP GS MPG FG% 3P% FT% RPG APG SPG BPG PPG";
const text = (cell: { value: string }) =>
  cell.value.replace(/[*†‡^]+$/, "").trim();
await using browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
const tables = await tableReader(browser);

async function extract(raw: string, qid: string) {
  if (!raw.includes(`"wgWikibaseItemId":"${qid}"`)) throw Error("本人不一致");
  const revision = Number(raw.match(/"wgRevisionId":([1-9]\d*)/)?.[1]);
  if (
    !Number.isSafeInteger(revision) ||
    (source && revision !== revisions.get(qid))
  )
    throw Error(`版不一致 ${qid}`);
  const lines: Line[] = [];
  for (const { label, section, nba, rows } of await tables(raw, true)) {
    let stage: "RS" | "PO";
    if (
      ["NBA", "NBA career statistics"].includes(section) &&
      ["Regular season", "Playoffs"].includes(label)
    )
      stage = label === "Playoffs" ? "PO" : "RS";
    else if (label === "NBA" && nba) stage = "RS";
    else continue;
    if (
      !rows.length ||
      rows[0].map(text).join(" ") !== header ||
      rows[0].length !== 13
    )
      throw Error("見出しが不正です");
    let remaining = 0,
      year = 0;
    for (const cells of rows.slice(1)) {
      if (remaining) remaining--;
      else {
        const first = cells.shift();
        if (!first || !/^[1-4]$/.test(first.span))
          throw Error("年の結合セルが不正です");
        const value = text(first);
        if (value === "Career" || value === "All-Star") break;
        if (stage === "RS" && /^20\d\d[–-]\d\d$/.test(value)) {
          year = Number(value.slice(0, 4));
          if (Number(value.slice(-2)) !== (year + 1) % 100)
            throw Error("年度不一致");
        } else if (stage === "PO" && /^20\d\d$/.test(value))
          year = Number(value) - 1;
        else throw Error(`年度が不正です ${value}`);
        remaining = Number(first.span) - 1;
      }
      if (
        playoffs ? stage !== "PO" || year < 2022 || year > 2025 : year >= 2022
      )
        continue;
      if (
        cells.length !== 12 ||
        cells.some((c) => c.span !== "1" || c.width !== "1")
      )
        throw Error("列数が不正です");
      const [team, gp, , min, fg, three, ft, reb, ast, stl, blk, pts] =
        cells.map(text);
      let code = teams.get(team.replace("L.A Clippers", "L.A. Clippers"));
      if (!code) throw Error(`チーム不明 ${team}`);
      if (code === "NOP" && year < 2013)
        code = [2005, 2006].includes(year) ? "NOK" : "NOH";
      if (
        !/^\d+$/.test(gp) ||
        Number(gp) < 1 ||
        Number(gp) > (stage === "RS" ? 86 : 28)
      )
        throw Error("GPが不正です");
      lines.push([
        year,
        stage,
        code,
        Number(gp),
        stat(min),
        stat(pts),
        stat(ast),
        stat(reb),
        stat(fg, true),
        stat(three, true),
        stat(ft, true),
        stat(blk),
        stat(stl),
      ]);
    }
    if (remaining) throw Error("結合セルが不足しています");
  }
  if (
    (!playoffs && !lines.length) ||
    new Set(lines.map((r) => r.slice(0, 3).join("/"))).size !== lines.length
  )
    throw Error("成績の欠落または重複");
  lines.sort(
    (a, b) => b[0] - a[0] || Number(a[1] === "PO") - Number(b[1] === "PO"),
  );
  return [revision, lines] as const;
}

const ids: Record<string, string> = {},
  qualified: Record<string, string> = {};
const groups = Array.from(
  { length: 10 },
  (): Record<string, Awaited<ReturnType<typeof extract>>> => ({}),
);
const brackets: Record<string, { advanced: Record<string, number> }> = playoffs
  ? read(join(playoffs, "../play-in.json"))
  : {};
const checks: Record<string, unknown> = {};
const links = [
  "# English Wikipedia NBA career tables",
  "",
  "English Wikipedia contributors · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)",
  "",
  "The following revisions were filtered and normalized. See [data notes](../README.md).",
  "",
];
let count = 0;
if (!playoffs) mkdirSync(cache, { recursive: true });
for (const qid of playoffs
  ? Object.keys(sources)
  : Object.keys(sources).sort()) {
  const [nba, title] = sources[qid];
  if (
    !/^Q[1-9]\d*$/.test(qid) ||
    typeof nba !== "string" ||
    !/^[1-9]\d*$/.test(nba) ||
    Object.values(ids).includes(nba)
  )
    throw Error(`選手IDが不正です ${qid}`);
  const path = join(cache, `${qid}.html.gz`);
  if (!playoffs && download && !existsSync(path)) {
    const url = replay
      ? `/w/index.php?oldid=${revisions.get(qid)}`
      : "/wiki/" +
        encodeURIComponent(title.replaceAll(" ", "_")).replaceAll("%2C", ",");
    const html = await fetchWiki(url, "Career");
    if (Buffer.byteLength(html) > 5_000_000) throw Error("記事が大きすぎます");
    writeFileSync(path, gzipSync(html));
  }
  if (!source && !existsSync(path)) {
    console.error(qid, "未取得");
    continue;
  }
  const html = gunzipSync(readFileSync(path)).toString("utf8");
  let entry: Awaited<ReturnType<typeof extract>>;
  try {
    entry = await extract(html, qid);
  } catch (error) {
    if (source || !browser.isConnected()) throw error;
    console.error(qid, String(error).slice(0, 80));
    continue;
  }
  const [revision, rows] = entry;
  ids[qid] = nba;
  if (playoffs) {
    const lines: Record<string, unknown> = {};
    for (const [year, , team, gp, , pts, ast, reb, , , , blk, stl] of rows) {
      const season = `${year}-${String(year + 1).slice(-2)}`;
      const limit = brackets[season].advanced[team];
      const values = [gp, pts, reb, ast, stl, blk];
      if (limit && gp > limit && !values.includes(null))
        lines[`${season}/${team}`] = values;
    }
    if (Object.keys(lines).length) checks[qid] = { nba, revision, lines };
    continue;
  }
  if (/.+ \(basketball, born \d{4}\)$/.test(title)) qualified[qid] = title;
  groups[Number(qid.at(-1))][qid] = entry;
  count += rows.length;
  links.push(
    `- [${qid}](https://en.wikipedia.org/w/index.php?oldid=${revision})`,
  );
}
if (playoffs) write(output, checks);
else {
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, "SOURCES.md"), `${links.join("\n")}\n`);
  write(join(output, "ids.json"), ids);
  write(join(output, "qualified.json"), qualified);
  for (const [i, group] of groups.entries())
    write(join(output, `career-${i}.json`), group);
  console.log(Object.keys(ids).length, "人", count, "行");
}

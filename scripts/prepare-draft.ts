import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import { fetchWiki, tableReader, teamCodes } from "./wiki.ts";

const {
  values,
  positionals: [cache],
} = parseArgs({
  options: { fetch: { type: "boolean" } },
  allowPositionals: true,
});
if (!cache) throw Error("保存先が必要です");
if (values.fetch) mkdirSync(cache, { mode: 0o700 });
async function read<T>(
  key: string,
  params: Record<string, string>,
): Promise<T> {
  const path = join(cache, `${key}.json`);
  if (!values.fetch) return JSON.parse(readFileSync(path, "utf8"));
  const query = new URLSearchParams({
    ...params,
    format: "json",
    formatversion: "2",
    maxlag: "5",
    maxage: "86400",
    smaxage: "86400",
  });
  const body = await fetchWiki(`/w/api.php?${query}`, "Draft");
  const result = JSON.parse(body);
  if (result.error) throw Error(result.error.code);
  writeFileSync(path, body);
  return result;
}
const teams = teamCodes(
  "Atlanta Hawks|Boston Celtics|Brooklyn Nets|Charlotte Hornets|Chicago Bulls|Cleveland Cavaliers|Dallas Mavericks|Denver Nuggets|Detroit Pistons|Golden State Warriors|Houston Rockets|Indiana Pacers|Los Angeles Clippers|Los Angeles Lakers|Memphis Grizzlies|Miami Heat|Milwaukee Bucks|Minnesota Timberwolves|New Orleans Pelicans|New York Knicks|Oklahoma City Thunder|Orlando Magic|Philadelphia 76ers|Phoenix Suns|Portland Trail Blazers|Sacramento Kings|San Antonio Spurs|Toronto Raptors|Utah Jazz|Washington Wizards|Seattle SuperSonics|New Jersey Nets|Charlotte Bobcats|New Orleans Hornets|New Orleans/Oklahoma City Hornets",
  "ATL BOS BKN CHA CHI CLE DAL DEN DET GSW HOU IND LAC LAL MEM MIA MIL MIN NOP NYK OKC ORL PHI PHX POR SAC SAS TOR UTA WAS SEA NJN CHA NOH NOK",
);
type PickRow = [number, number, number, string];
type Sections = {
  parse: { sections: { line: string; index: string }[]; revid: number };
};
type Section = { parse: { title: string; revid: number; text: string } };
type Lookup = {
  query: {
    redirects?: { from: string; to: string }[];
    pages: {
      title: string;
      ns: number;
      pageprops: { wikibase_item: string };
    }[];
  };
};
const counts: Record<number, number> = {
  2003: 58,
  2004: 59,
  2022: 58,
  2023: 58,
  2024: 58,
  2025: 59,
};
const revisions: Record<number, number> = {},
  selections = new Map<string, PickRow>();
await using browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
const tables = await tableReader(browser);
for (let year = 2003; year <= 2026; year++) {
  const { parse: page } = await read<Sections>(`s${year}`, {
    action: "parse",
    page: `${year}_NBA_draft`,
    prop: "sections|revid",
  });
  const sections = page.sections.filter((s) =>
    /^(draft selections?|draft picks|selections)$/i.test(s.line),
  );
  if (sections.length !== 1) throw Error(`指名表を特定できません ${year}`);
  const { parse } = await read<Section>(`t${year}`, {
    action: "parse",
    oldid: String(page.revid),
    section: sections[0].index,
    prop: "text|revid",
    disableeditsection: "1",
    disabletoc: "1",
  });
  if (
    parse.title !== `${year} NBA draft` ||
    parse.revid !== page.revid ||
    !Number.isSafeInteger(page.revid) ||
    page.revid <= 0
  )
    throw Error(`版が不一致 ${year}`);
  revisions[year] = page.revid;
  let pick = 0;
  for (const { rows } of await tables(parse.text)) {
    if (rows.length < 12) continue;
    const h = rows[0].map((c) => c.value);
    if (
      !["Rnd.", "Round"].includes(h[0]) ||
      h[1] !== "Pick" ||
      h[2] !== "Player" ||
      h[5] !== "Team"
    )
      throw Error("指名表の列が不正です");
    for (const cells of rows.slice(1)) {
      if (cells.length === 2 || cells[2].value === "Forfeited Pick") {
        if (!cells.some((c) => /forfeit/i.test(c.value)))
          throw Error("没収以外の空欄です");
        continue;
      }
      const links = cells[2].links;
      if (links.length !== 1) throw Error("選手リンクが不正です");
      const name = decodeURIComponent(
        links[0].slice(6).split("#")[0],
      ).replaceAll("_", " ");
      // 交渉権の移動先ではなく、先頭の指名球団を採用する。
      const team = teams.get(cells[5].value.split("(")[0].trim());
      pick++;
      if (
        !team ||
        !name ||
        selections.has(name) ||
        !/^[12]$/.test(cells[0].value) ||
        cells[1].value !== String(pick)
      )
        throw Error(`指名行が不正です ${year}`);
      selections.set(name, [year, Number(cells[0].value), pick, team]);
    }
  }
  if (pick !== (counts[year] ?? 60)) throw Error(`指名数が不一致 ${year}`);
}
const picks: Record<string, PickRow> = {},
  qualified: Record<string, string> = {};
const titles = [...selections.keys()];
for (let start = 0; start < titles.length; start += 50) {
  const batch = titles.slice(start, start + 50);
  const { query } = await read<Lookup>(`q${start}`, {
    action: "query",
    prop: "pageprops",
    ppprop: "wikibase_item",
    redirects: "1",
    titles: batch.join("|"),
  });
  const redirects = new Map(query.redirects?.map((r) => [r.from, r.to]));
  const pages = new Map(
    query.pages
      .filter((p) => p.ns === 0)
      .map((p) => [p.title, p.pageprops.wikibase_item]),
  );
  for (const title of batch) {
    const canonical = redirects.get(title) ?? title;
    const id = pages.get(canonical),
      row = selections.get(title);
    if (!row || !id || !/^Q[1-9]\d*$/.test(id) || picks[id])
      throw Error("選手IDが不正または重複しています");
    picks[id] = row;
    if (/.+ \(basketball, born \d{4}\)$/.test(canonical))
      qualified[id] = canonical;
  }
}
console.log(JSON.stringify({ revisions, picks, qualified }));

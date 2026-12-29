"""Offline English Wikipedia NBA table projection. No downloads during build or CI."""
import argparse
import gzip
import json
import re
import sys
from pathlib import Path
from time import sleep
from urllib.parse import quote
from urllib.request import Request, urlopen

from lxml import html

teams = dict(zip(
    ("Atlanta|Boston|Brooklyn|Charlotte|Chicago|Cleveland|Dallas|Denver|Detroit|Golden State|"
     "Houston|Indiana|L.A. Clippers|L.A. Lakers|Memphis|Miami|Milwaukee|Minnesota|"
     "New Orleans|New York|Oklahoma City|Orlando|Philadelphia|Phoenix|Portland|"
     "Sacramento|San Antonio|Toronto|Utah|Washington|Seattle|New Jersey|New Orleans/Oklahoma City").split("|"),
    "ATL BOS BKN CHA CHI CLE DAL DEN DET GSW HOU IND LAC LAL MEM MIA MIL MIN NOP NYK OKC ORL PHI PHX POR SAC SAS TOR UTA WSH SEA NJN NOK".split(),
    strict=True,
))
header = "Year Team GP GS MPG FG% 3P% FT% RPG APG SPG BPG PPG".split()
stages = {"Regular season": "RS", "Playoffs": "PO"}


def text(cell):
    return " ".join(cell.text_content().split()).rstrip("*†‡^").strip()


def number(value, percentage=False):
    if value in {"", "–", "—", "-"}:
        return None
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?|\.[0-9]+", value):
        raise ValueError(value)
    n = float(value)
    if percentage and n > 1:
        # Invalid percentages (e.g. a missing decimal point) must not become real values.
        print("Ignoring invalid shooting rate:", value, file=sys.stderr)
        return None
    if n > 100:
        raise ValueError(value)
    return round(100 * n, 1) if percentage else n


def lines(table, stage, playoffs=False):
    rows = table.xpath("./tbody/tr|./tr")
    if [text(c) for c in rows[0].xpath("./th|./td")] != header:
        raise ValueError("headers")
    remaining = 0
    for tr in rows[1:]:
        cells = tr.xpath("./td|./th")
        if remaining:
            remaining -= 1
        else:
            first = cells.pop(0)
            label = text(first)
            if label in ("Career", "All-Star"):
                break
            if stage == "RS" and re.fullmatch(r"20\d\d[–-]\d\d", label):
                year = int(label[:4])
                if int(label[-2:]) != (year + 1) % 100:
                    raise ValueError(label)
            elif stage == "PO" and re.fullmatch(r"20\d\d", label):
                year = int(label) - 1
            else:
                raise ValueError(label)
            remaining = int(first.get("rowspan", "1")) - 1
            if not 0 <= remaining <= 3:
                raise ValueError("rowspan")
        if playoffs and (stage != "PO" or not 2022 <= year <= 2025):
            continue
        if not playoffs and year >= 2022:
            continue
        if len(cells) != 12 or any(c.get("colspan","1") != "1" or c.get("rowspan","1") != "1" for c in cells):
            raise ValueError("split")
        team, gp, _, mpg, fg, three, ft, reb, ast, stl, blk, pts = map(text, cells)
        code = teams[team.replace("L.A Clippers", "L.A. Clippers")]
        if code == "NOP" and year < 2013:
            code = "NOK" if year in (2005, 2006) else "NOH"
        if not gp.isdigit() or not 1 <= int(gp) <= (86 if stage == "RS" else 28):
            raise ValueError("GP")
        yield [year, stage, code, int(gp), number(mpg), number(pts), number(ast), number(reb),
               number(fg, True), number(three, True), number(ft, True), number(blk), number(stl)]
    if remaining:
        raise ValueError("rowspan")


def extract(raw, qid, playoffs=False):
    if f'"wgWikibaseItemId":"{qid}"' not in raw:
        raise ValueError("identity")
    revision = int(re.search(r'"wgRevisionId":([1-9]\d*)', raw)[1])
    doc = html.fromstring(raw)
    for note in doc.xpath("//style|//sup|//span[contains(@class,'mw-editsection')]"):
        note.drop_tree()
    seasons = []
    for table in doc.xpath('//table[contains(@class,"wikitable")]'):
        topic = table.xpath("preceding::*[self::h2 or self::h3 or self::h4 or self::h5][1]")
        if not topic:
            continue
        label = text(topic[0])
        parent = table.xpath("preceding::h2[1]" if topic[0].tag == "h3" else "preceding::h3[1]")
        section = text(parent[0]) if parent else ""
        if label in stages and section in ("NBA", "NBA career statistics"):
            seasons.extend(lines(table, stages[label], playoffs))
        elif label == "NBA" and table.xpath('.//tr[2]/*[1]/a[contains(@title,"NBA season")]'):
            seasons.extend(lines(table, "RS", playoffs))
    if (not playoffs and not seasons) or len({tuple(r[:3]) for r in seasons}) != len(seasons):
        raise ValueError("empty or duplicate")
    return revision, sorted(seasons, key=lambda row: (-row[0], row[1] == "PO"))


def read(cache, qid, title, fetch, revision=None):
    path = cache / f"{qid}.html.gz"
    if fetch and not path.exists():
        sleep(1.15)
        url = "https://en.wikipedia.org/wiki/" + quote(title.replace(" ", "_"), safe="(),'")
        if revision:
            url = f"https://en.wikipedia.org/w/index.php?oldid={revision}"
        req = Request(url, headers={
            "User-Agent": "NBA-Scores-Career/1.0 (https://github.com/ttokutake/nba-scores)",
            "Accept-Encoding": "gzip",
        })
        with urlopen(req, timeout=25) as res:
            data = res.read(5_000_000)
        path.write_bytes(data if data.startswith(b"\x1f\x8b") else gzip.compress(data))
    return gzip.decompress(path.read_bytes()).decode()


def playoff_index(cache, source, output):
    # Reuse the offline source revisions. Never infer a postseason from missing rows.
    brackets = json.loads((source.parent / "play-in.json").read_text())
    ids = json.loads((source / "ids.json").read_text())
    index = {}
    for file in sorted(source.glob("career-*.json")):
        for qid, (revision, _) in json.loads(file.read_text()).items():
            actual, rows = extract(read(cache, qid, "", False), qid, playoffs=True)
            if actual != revision:
                raise ValueError(f"Wrong cached revision for {qid}")
            matches = {}
            for y, _, team, gp, _, pts, ast, reb, _, _, _, blk, stl in rows:
                season = f"{y}-{(y + 1) % 100:02}"
                limit = brackets[season]["advanced"].get(team)
                values = [gp, pts, reb, ast, stl, blk]
                if limit and gp > limit and None not in values:
                    matches[f"{season}/{team}"] = values
            if matches:
                index[qid] = {"nba": ids[qid], "revision": revision, "lines": matches}
    output.write_text(json.dumps(index, separators=(",", ":")) + "\n")


def main():
    args = argparse.ArgumentParser()
    args.add_argument("cache", type=Path)
    args.add_argument("output", type=Path)
    args.add_argument("--fetch", action="store_true")
    args.add_argument("--replay", type=Path, help="Use the article revisions in an existing index")
    args.add_argument("--playoffs", type=Path, help="Only project explicit PO rows from these cached career revisions")
    options = args.parse_args()
    if options.playoffs:
        return playoff_index(options.cache, options.playoffs, options.output)
    options.output.mkdir(parents=True, exist_ok=True)
    ids, qualified = {}, {}
    links = ["# English Wikipedia NBA career tables", "", "English Wikipedia contributors · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)", "", "The following revisions were filtered and normalized. See [data notes](../README.md).", ""]
    groups = [{} for _ in range(10)]
    options.cache.mkdir(parents=True, exist_ok=True)
    revisions = {}
    if options.replay:
        for f in options.replay.glob("career-*.json"):
            revisions.update({k: v[0] for k, v in json.loads(f.read_text()).items()})
        names = json.loads((options.replay / "qualified.json").read_text())
        sources = {k: (v, names.get(k, "")) for k, v in json.loads((options.replay / "ids.json").read_text()).items()}
        if revisions.keys() != sources.keys():
            raise ValueError("Incomplete source index")
    else:
        sources = json.loads((options.cache / "sources.json").read_text())
    for qid, (nba, title) in sorted(sources.items()):
        if not re.fullmatch(r"Q[1-9]\d*", qid) or not re.fullmatch(r"[1-9]\d*", nba) or nba in ids.values():
            raise ValueError(qid)
        try:
            raw = read(options.cache, qid, title, options.fetch, revisions.get(qid))
            entry = extract(raw, qid)
        except (FileNotFoundError, KeyError, ValueError, IndexError, TypeError) as e:
            if options.replay:
                raise
            print(qid, title, str(e)[:70], file=sys.stderr)
            continue
        if options.replay and entry[0] != revisions[qid]:
            raise ValueError(f"Wrong cached revision for {qid}")
        ids[qid] = nba
        if re.fullmatch(r".+ \(basketball, born [0-9]{4}\)", title):
            qualified[qid] = title
        groups[int(qid[-1])][qid] = entry
        links.append(f"- [{qid}](https://en.wikipedia.org/w/index.php?oldid={entry[0]})")
    (options.output / "SOURCES.md").write_text("\n".join(links) + "\n")
    for name, data in [("ids", ids), ("qualified", qualified), *[(f"career-{i}", g) for i, g in enumerate(groups)]]:
        (options.output / f"{name}.json").write_text(json.dumps(data, separators=(",", ":")) + "\n")
    print(len(ids), "players", sum(len(v[1]) for g in groups for v in g.values()), "rows")


if __name__ == "__main__":
    main()

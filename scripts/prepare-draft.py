"""Offline preparation only. Read cached MediaWiki responses, never query on a player tap."""
import gzip
import json
import re
import sys
from pathlib import Path
from time import sleep
from urllib.parse import unquote, urlencode
from urllib.request import Request, urlopen

from lxml import html

cache = Path(sys.argv[1])
download = sys.argv[2:] == ["--fetch"]
names = (
    "Atlanta Hawks|Boston Celtics|Brooklyn Nets|Charlotte Hornets|Chicago Bulls|Cleveland Cavaliers|"
    "Dallas Mavericks|Denver Nuggets|Detroit Pistons|Golden State Warriors|Houston Rockets|Indiana Pacers|"
    "Los Angeles Clippers|Los Angeles Lakers|Memphis Grizzlies|Miami Heat|Milwaukee Bucks|Minnesota Timberwolves|"
    "New Orleans Pelicans|New York Knicks|Oklahoma City Thunder|Orlando Magic|Philadelphia 76ers|Phoenix Suns|"
    "Portland Trail Blazers|Sacramento Kings|San Antonio Spurs|Toronto Raptors|Utah Jazz|Washington Wizards|"
    "Seattle SuperSonics|New Jersey Nets|Charlotte Bobcats|New Orleans Hornets|New Orleans/Oklahoma City Hornets"
)
codes = "ATL BOS BKN CHA CHI CLE DAL DEN DET GSW HOU IND LAC LAL MEM MIA MIL MIN NOP NYK OKC ORL PHI PHX POR SAC SAS TOR UTA WAS SEA NJN CHA NOH NOK"
teams = dict(zip(names.split("|"), codes.split(), strict=True))


def rows(text):
    root = html.fromstring(text)
    for note in root.xpath("//style|//sup"):
        note.drop_tree()
    for table in root.xpath("//table"):
        lines = table.xpath("./tbody/tr|./tr")
        if len(lines) < 12:
            continue
        header = [c.text_content().strip() for c in lines[0].xpath("./th|./td")]
        if header[1:3] != ["Pick", "Player"] or header[5] != "Team" or header[0] not in ("Rnd.", "Round"):
            raise ValueError(header)
        for line in lines[1:]:
            cells = line.xpath("./th|./td")
            if len(cells) == 2 or cells[2].text_content().strip() == "Forfeited Pick":
                if "forfeit" not in line.text_content().lower():
                    raise ValueError("Unexpected skipped pick")
                continue
            link, = cells[2].xpath(".//a[starts-with(@href,'/wiki/')]/@href")
            title = unquote(link[6:].split("#")[0]).replace("_", " ")
            # The first team made the pick. Later rights transfers are annotations.
            team = cells[5].text_content().split("(")[0].strip()
            yield title, int(cells[0].text_content()), int(cells[1].text_content()), teams[team]


def read(key, **params):
    path = cache / f"{key}.json"
    if not download:
        return json.loads(path.read_bytes())
    sleep(1.15)
    query = urlencode(dict(params, format="json", formatversion=2, maxlag=5, maxage=86400, smaxage=86400))
    req = Request("https://en.wikipedia.org/w/api.php?" + query, headers={
        "User-Agent": "NBA-Scores-Draft/1.0 (https://github.com/ttokutake/nba-scores)",
        "Accept-Encoding": "gzip",
    })
    with urlopen(req, timeout=35) as response:
        body = response.read()
        if response.headers.get("Content-Encoding") == "gzip":
            body = gzip.decompress(body)
    result = json.loads(body)
    if "error" in result:
        raise ValueError(result["error"]["code"])
    path.write_bytes(body)
    return result


def build():
    revisions, selections = {}, {}
    counts = {2003: 58, 2004: 59, 2022: 58, 2023: 58, 2024: 58, 2025: 59}
    for year in range(2003, 2027):
        page = read(f"s{year}", action="parse", page=f"{year}_NBA_draft", prop="sections|revid")["parse"]
        index, = [s["index"] for s in page["sections"] if s["line"].lower() in {
            "draft selections", "draft picks", "draft selection", "selections"
        }]
        section = read(f"t{year}", action="parse", oldid=page["revid"], section=index,
                       prop="text|revid", disableeditsection=1, disabletoc=1)["parse"]
        if section["title"] != f"{year} NBA draft" or section["revid"] != page["revid"]:
            raise ValueError(year)
        revisions[year] = section["revid"]
        entries = list(rows(section["text"]))
        if len(entries) != counts.get(year, 60):
            raise ValueError((year, len(entries)))
        for expected, (title, rnd, pick, team) in enumerate(entries, 1):
            if pick != expected or rnd not in (1, 2) or title in selections:
                raise ValueError(title)
            selections[title] = [year, rnd, pick, team]

    picks, qualified = {}, {}
    titles = list(selections)
    for start in range(0, len(titles), 50):
        query = read(f"q{start}", action="query", prop="pageprops", ppprop="wikibase_item",
                     redirects=1, titles="|".join(titles[start:start+50]))["query"]
        redirects = {r["from"]: r["to"] for r in query.get("redirects", [])}
        pages = {p["title"]: p["pageprops"]["wikibase_item"] for p in query["pages"] if p["ns"] == 0}
        for title in titles[start:start+50]:
            canonical = redirects.get(title, title)
            qid = pages[canonical]
            if not re.fullmatch(r"Q[1-9]\d*", qid) or qid in picks:
                raise ValueError(title)
            picks[qid] = selections[title]
            if re.fullmatch(r".+ \(basketball, born [0-9]{4}\)", canonical):
                qualified[qid] = canonical
    return {"revisions": revisions, "picks": picks, "qualified": qualified}


if __name__ == "__main__":
    if download:
        cache.mkdir(mode=0o700)
    print(json.dumps(build(), ensure_ascii=False))

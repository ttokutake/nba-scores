import { setTimeout as sleep } from "node:timers/promises";
import type { Browser } from "@playwright/test";

export function teamCodes(names: string, codes: string) {
  const labels = names.split("|");
  const values = codes.split(" ");
  if (labels.length !== values.length)
    throw Error("チーム名と略称の件数が不一致です");
  return new Map(labels.map((name, i) => [name, values[i]]));
}

// 通信は明示的な更新時に Node から直列で行う。外部の HTML はページとして開かない。
export async function fetchWiki(path: string, source: "Draft" | "Career") {
  await sleep(1150);
  const res = await fetch(`https://en.wikipedia.org${path}`, {
    headers: {
      "User-Agent": `NBA-Scores-${source}/1.0 (https://github.com/ttokutake/nba-scores)`,
      "Accept-Encoding": "gzip",
    },
    signal: AbortSignal.timeout(source === "Draft" ? 35000 : 25000),
  });
  if (!res.ok)
    throw Error(
      `Wikipedia HTTP ${res.status} Retry-After: ${res.headers.get("retry-after") ?? "–"}`,
    );
  return res.text();
}

export async function tableReader(browser: Browser) {
  const page = await browser.newPage({
    offline: true,
    serviceWorkers: "block",
  });
  await page.route("**/*", (route) => route.abort());
  return (html: string, career = false) =>
    page.evaluate(
      ({ html, career }) => {
        const doc = new DOMParser().parseFromString(html, "text/html");
        for (const note of doc.querySelectorAll(
          career ? 'style,sup,span[class*="mw-editsection"]' : "style,sup",
        ))
          note.remove();
        const preceding = (table: Element, selector: string) =>
          doc.evaluate(
            `preceding::${selector}[1]`,
            table,
            null,
            XPathResult.FIRST_ORDERED_NODE_TYPE,
            null,
          ).singleNodeValue;
        const text = (el: Node | null) =>
          (el?.textContent ?? "").trim().replace(/\s+/g, " ");
        return Array.from(
          doc.querySelectorAll<HTMLTableElement>(
            career ? 'table[class*="wikitable"]' : "table",
          ),
          (table) => {
            const topic = preceding(
              table,
              "*[self::h2 or self::h3 or self::h4 or self::h5]",
            );
            return {
              label: text(topic),
              section: text(
                preceding(table, topic?.nodeName === "H3" ? "h2" : "h3"),
              ),
              nba: !!table.querySelector(
                'tr:nth-of-type(2) > :first-child > a[title*="NBA season"]',
              ),
              rows: Array.from(table.rows, (row) =>
                Array.from(row.cells, (cell) => ({
                  value: text(cell),
                  span: cell.getAttribute("rowspan") ?? "1",
                  width: cell.getAttribute("colspan") ?? "1",
                  links: career
                    ? []
                    : Array.from(
                        cell.querySelectorAll('a[href^="/wiki/"]'),
                        (a) => a.getAttribute("href") ?? "",
                      ),
                })),
              ),
            };
          },
        );
      },
      { html, career },
    );
}

import { draftPick, qualifiedArticle } from "./draft.ts";
import { normalizedName } from "./model.ts";

// Query only the selected player's public English article. Never search by keywords.
const wiki = "https://www.wikidata.org/w/api.php";
const commons = "https://commons.wikimedia.org/w/api.php";
type WikiResponse = {
  entities?: Record<string, Entity>;
  query?: { pages?: { title: string; imageinfo?: Info[] }[] };
};
type Lookup = (url: URL) => Promise<WikiResponse>;
let resume = 0;
async function query(
  api: string,
  params: Record<string, string>,
  signal: AbortSignal,
  lookup?: Lookup,
): Promise<WikiResponse | undefined> {
  if (!lookup && Date.now() < resume) return;
  const url = new URL(api);
  url.search = new URLSearchParams({
    ...params,
    format: "json",
    formatversion: "2",
    origin: "*",
    maxage: "86400",
    smaxage: "86400",
  }).toString();
  if (lookup) return lookup(url);
  const res = await fetch(url, {
    signal,
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    headers: {
      "Api-User-Agent":
        "NBA-Scores/1.0 (https://github.com/ttokutake/nba-scores)",
    },
  });
  if (res.status === 429 || res.status === 503) {
    const wait = res.headers.get("retry-after") ?? "";
    const until = /^\d+$/.test(wait)
      ? Date.now() + Number(wait) * 1000
      : Date.parse(wait);
    resume = Math.max(Date.now() + 60000, until || 0);
  }
  if (!res.ok) return;
  return res.json();
}
type Claim = {
  rank: string;
  mainsnak: {
    datavalue?: {
      value?: { id?: string; time?: string; precision?: number } | string;
    };
  };
};
type Entity = {
  claims: Record<string, Claim[]>;
  sitelinks: { enwiki?: { title: string } };
};
const simplify = (s: string) =>
  normalizedName(s)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
export function playerInfo(
  name: string,
  entities: Record<string, Entity>,
  birthDate?: string | null,
) {
  const qualified = qualifiedArticle(name, birthDate);
  const candidates = Object.entries(entities).filter(([, item]) => {
    const has = (key: string, id: string) =>
      item.claims?.[key]?.some((c) => {
        const value = c.mainsnak.datavalue?.value;
        return (
          c.rank !== "deprecated" &&
          typeof value === "object" &&
          value?.id === id
        );
      });
    return (
      has("P31", "Q5") &&
      has("P106", "Q3665646") &&
      item.claims.P3647?.some(
        (c) =>
          c.rank !== "deprecated" &&
          /^\d+$/.test(String(c.mainsnak.datavalue?.value)),
      )
    );
  });
  // Preserve the existing photo lookup. Only the data indexes use birth-qualified titles.
  const original = candidates.filter(([, item]) => {
    const title = item.sitelinks?.enwiki?.title;
    return (
      title &&
      normalizedName(title.replace(/ \(basketball\)$/, "")) ===
        normalizedName(name)
    );
  });
  const files =
    original.length === 1 ? portraitFiles(name, original[0][1].claims.P18) : [];
  const matches = qualified
    ? candidates.filter(
        ([id, item]) =>
          id === qualified.id &&
          item.sitelinks?.enwiki?.title === qualified.title,
      )
    : original;
  if (matches.length !== 1)
    return files.length
      ? { files, draft: undefined, person: undefined }
      : undefined;
  const [id, { claims }] = matches[0];
  const dates = (claims.P569 ?? []).flatMap((c) => {
    const value = c.mainsnak.datavalue?.value;
    return c.rank !== "deprecated" &&
      typeof value === "object" &&
      value?.precision === 11 &&
      value.time
      ? [value.time.slice(1, 11)]
      : [];
  });
  const nba = claims.P3647.filter((c) => c.rank !== "deprecated");
  const person =
    nba.length === 1 &&
    (!qualified || dates.length === 1) &&
    (!birthDate || dates.every((date) => date === birthDate))
      ? { qid: id, nba: String(nba[0].mainsnak.datavalue?.value) }
      : undefined;
  return {
    birthMatched: !!birthDate && dates.length === 1 && dates[0] === birthDate,
    files,
    draft: person ? draftPick(id) : undefined,
    person,
  };
}
function portraitFiles(name: string, images?: Claim[]) {
  const key = simplify(name);
  if (!key.includes(" ")) return [];
  const files = (images ?? [])
    .filter((c) => c.rank !== "deprecated")
    .sort(
      (a, b) => Number(b.rank === "preferred") - Number(a.rank === "preferred"),
    );
  const candidates = new Set<string>();
  for (const c of files) {
    const file = c.mainsnak.datavalue?.value;
    if (
      typeof file === "string" &&
      /^[^|/\\<>]{1,200}\.(?:jpe?g|png|webp)$/i.test(file) &&
      simplify(file).startsWith(`${key} `)
    )
      candidates.add(file);
    if (candidates.size === 3) break;
  }
  return [...candidates];
}
type Info = {
  thumburl: string;
  extmetadata: Record<string, { value: string }>;
};
export function credit(file: string, info: Info) {
  const meta = info.extmetadata;
  const field = (key: string) => meta[key]?.value?.trim() ?? "";
  const license = field("LicenseShortName");
  const allowed = /^CC (BY|BY-SA) (2\.0|2\.5|3\.0|4\.0)$/.exec(license);
  if (!allowed || field("Restrictions") || field("Attribution")) return;
  const terms = `https://creativecommons.org/licenses/${allowed[1].toLowerCase()}/${allowed[2]}/`;
  if (field("LicenseUrl").replace(/\/$/, "") !== terms.slice(0, -1)) return;
  const author = field("Artist")
    .replace(/^<a [^>]+>([^<>]+)<\/a>$/i, "$1")
    .trim();
  if (!author || /[<>&]/.test(author) || author.length > 100) return;
  const url = new URL(info.thumburl);
  if (
    !["https://thumb.wikimedia.org", "https://upload.wikimedia.org"].includes(
      url.origin,
    ) ||
    url.username ||
    url.password ||
    !url.pathname.startsWith("/wikipedia/commons/thumb/")
  )
    return;
  const parts = decodeURIComponent(url.pathname).split("/");
  if (
    parts.at(-2) !== file.replaceAll(" ", "_") ||
    !parts.at(-1)?.startsWith("250px-")
  )
    return;
  return {
    author,
    license,
    terms,
    url: url.href,
    source:
      "https://commons.wikimedia.org/wiki/File:" +
      encodeURIComponent(file.replaceAll(" ", "_")),
  };
}
export async function wikiPlayer(
  name: string,
  signal: AbortSignal,
  birthDate: string | null,
  lookup?: Lookup,
) {
  if (!name || /[|<>\p{Cc}]/u.test(name)) return;
  const data = await query(
    wiki,
    {
      action: "wbgetentities",
      sites: "enwiki",
      titles: [
        name,
        `${name} (basketball)`,
        qualifiedArticle(name, birthDate)?.title,
      ]
        .filter(Boolean)
        .join("|"),
      props: "claims|sitelinks",
      sitefilter: "enwiki",
    },
    signal,
    lookup,
  );
  if (!data?.entities) return;
  return playerInfo(name, data.entities, birthDate);
}
// Upload timestamps can refer to a later crop. Compare only reliable capture dates.
function captured(info: Info) {
  const day = info.extmetadata.DateTimeOriginal?.value?.match(
    /^\d{4}-\d{2}-\d{2}(?= |T|$)/,
  )?.[0];
  if (!day) return;
  const time = Date.parse(day);
  if (time <= Date.now() && new Date(time).toISOString().startsWith(day))
    return day;
}
export async function portrait(
  files: string[],
  signal: AbortSignal,
  lookup?: Lookup,
) {
  const result = await query(
    commons,
    {
      action: "query",
      titles: files.map((file) => `File:${file}`).join("|"),
      prop: "imageinfo",
      iiprop: "url|extmetadata",
      iiextmetadatafilter:
        "LicenseShortName|LicenseUrl|Artist|Attribution|Restrictions" +
        (files.length > 1 ? "|DateTimeOriginal" : ""),
      iiurlwidth: "250",
    },
    signal,
    lookup,
  );
  const pages = result?.query?.pages;
  if (!pages?.length) throw Error("Missing Commons response");
  let best: ReturnType<typeof credit>;
  let date: string | undefined;
  for (const file of files) {
    const info = pages.find((page) => page.title === `File:${file}`)
      ?.imageinfo?.[0];
    if (!info) continue;
    try {
      const photo = credit(file, info);
      if (!photo) continue;
      const day = captured(info);
      if (!best || (date && day && day > date)) {
        best = photo;
        date = day;
      }
    } catch {
      // An invalid candidate must not displace a verified photo.
    }
  }
  return best;
}

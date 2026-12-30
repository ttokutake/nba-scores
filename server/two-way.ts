// SportsDataverse, CC BY 4.0 (see README for source and limits).
import { type Code, normalizedName } from "../src/model.ts";

// NBA franchise IDs 1610612737–1610612766, independent of SportAPI IDs.
const franchises: Code[] = [
  "ATL",
  "BOS",
  "CLE",
  "NOP",
  "CHI",
  "DAL",
  "DEN",
  "GSW",
  "HOU",
  "LAC",
  "LAL",
  "MIA",
  "MIL",
  "MIN",
  "BKN",
  "NYK",
  "ORL",
  "IND",
  "PHI",
  "PHX",
  "POR",
  "SAC",
  "SAS",
  "OKC",
  "TOR",
  "UTA",
  "MEM",
  "WSH",
  "DET",
  "CHA",
];
const hours = 3600_000;
const source = "sportsdataverse/sportsdataverse-data/releases";
const tag = "nba_stats_rosters";
const storageKey = "two-way:names:v1";
type Snapshot = { updated: number; keys: string[] };
type Entry = { next: number; snapshot?: Snapshot; issue?: string };

// Persist only these short diagnostic codes, never a URL, response body or exception.
class SourceFailure extends Error {
  readonly retryAt: number;
  constructor(code: string, retryAt = 0) {
    super(code);
    this.retryAt = retryAt;
  }
}
function checkResponse(response: Response, now: number) {
  if (response.ok) return;
  const wait = response.headers.get("Retry-After") ?? "";
  const retryAt = /^\d+$/.test(wait)
    ? now + Number(wait) * 1000
    : Date.parse(wait);
  throw new SourceFailure(
    `csv-${response.status}`,
    Number.isFinite(retryAt) ? retryAt : 0,
  );
}
export type TwoWayStore = {
  get(key: typeof storageKey): Promise<Entry | undefined>;
  put(key: typeof storageKey, value: Entry): Promise<void>;
};

async function digest(bytes: Uint8Array<ArrayBuffer>) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
const fingerprint = (team: Code, name: string) =>
  digest(new TextEncoder().encode(JSON.stringify([team, name])));

// The published schema has one record per line, including quoted fields with commas.
function split(line: string) {
  const fields: string[] = [];
  const field = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/y;
  for (;;) {
    const m = field.exec(line);
    if (!m) throw Error("csv");
    fields.push(m[1]?.replaceAll('""', '"') ?? m[2]);
    if (!m[3]) return fields;
  }
}
export async function indexRoster(csv: string, season: number) {
  const [header, ...lines] = csv.trimEnd().split(/\r?\n/);
  const fields = split(header);
  if (new Set(fields).size !== fields.length || lines.length > 900)
    throw Error("schema");
  const teams = new Map<Code, number>();
  const ids = new Set<string>();
  const names = new Map<string, number>();
  const candidates: { code: Code; name: string; key: string }[] = [];
  for (const line of lines) {
    const values = split(line);
    if (values.length !== fields.length) throw Error("columns");
    const get = (name: string) => values[fields.indexOf(name)] ?? "";
    const code = franchises[Number(get("team_id")) - 1610612737];
    const id = get("player_id"),
      name = normalizedName(get("player")),
      flag = get("supplemental_status");
    const key = `${code}:${name}`;
    if (
      !code ||
      get("league_id") !== "00" ||
      get("season") !== String(season) ||
      !/^\d+$/.test(id) ||
      ids.has(id) ||
      !name ||
      !["0", "1"].includes(flag)
    )
      throw Error("row");
    ids.add(id);
    names.set(key, (names.get(key) ?? 0) + 1);
    teams.set(code, (teams.get(code) ?? 0) + Number(flag));
    if (flag === "1") candidates.push({ code, name, key });
  }
  if (teams.size !== 30 || [...teams.values()].some((n) => n > 3))
    throw Error("coverage");
  return Promise.all(
    candidates
      .filter((c) => names.get(c.key) === 1)
      .map((c) => fingerprint(c.code, c.name)),
  );
}

async function download(fetcher: typeof fetch, now: number): Promise<Snapshot> {
  const date = new Date(now);
  const season = date.getUTCFullYear() + Number(date.getUTCMonth() >= 9);
  const file = `rosters_${season}.csv`;
  const options = {
    signal: AbortSignal.timeout(8000),
    headers: { "User-Agent": "nba-scores-roster" },
  };
  // The public release asset supplies its own timestamp. No GitHub REST quota.
  const request = { ...options, redirect: "manual" as const };
  let response = await fetcher(
    `https://github.com/${source}/download/${tag}/${file}`,
    request,
  );
  if (response.status === 302) {
    const location = new URL(response.headers.get("location") ?? "about:blank");
    if (
      location.origin !== "https://release-assets.githubusercontent.com" ||
      location.username ||
      location.password
    )
      throw new SourceFailure("redirect");
    response = await fetcher(location.href, request);
  }
  checkResponse(response, now);
  const updated = Date.parse(response.headers.get("Last-Modified") ?? "");
  const size = Number(response.headers.get("Content-Length"));
  const disposition = response.headers.get("Content-Disposition");
  if (
    !Number.isFinite(updated) ||
    updated > now ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size > 180000 ||
    disposition !== `attachment; filename=${file}`
  )
    throw new SourceFailure("asset");
  if (now - updated >= 36 * hours) throw new SourceFailure("stale");
  if (
    /no-store|no-cache|private/i.test(
      response.headers.get("cache-control") ?? "",
    )
  )
    throw new SourceFailure("cache-policy");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== size) throw new SourceFailure("size");
  try {
    const keys = await indexRoster(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      season,
    );
    return { updated, keys };
  } catch {
    throw new SourceFailure("schema");
  }
}

export class TwoWay {
  private entry?: Entry;
  private pending?: Promise<void>;
  private store: TwoWayStore;
  private fetcher: typeof fetch;
  private background?: (task: Promise<void>) => void;
  constructor(
    store: TwoWayStore,
    fetcher: typeof fetch = fetch,
    background?: (task: Promise<void>) => void,
  ) {
    this.background = background;
    this.store = store;
    this.fetcher = fetcher.bind(globalThis);
  }
  get inFlight() {
    return this.pending;
  }
  startRefresh() {
    this.background?.(this.refresh());
  }
  refresh() {
    if (this.entry && Date.now() < this.entry.next) return Promise.resolve();
    this.pending ??= this.update()
      .catch(() => {
        this.entry = { next: Date.now() + hours, issue: "storage" };
      })
      .finally(() => {
        this.pending = undefined;
      });
    return this.pending;
  }
  status() {
    if (this.pending) return "loading";
    return (
      this.entry?.issue ?? (this.entry?.snapshot ? "ready" : "unavailable")
    );
  }
  private async update() {
    const now = Date.now();
    const old = await this.store.get(storageKey);
    // A legacy reservation with no snapshot or issue could hide a failure for 24 h.
    if (
      old &&
      old.next > now &&
      (old.snapshot || old.issue) &&
      old.issue !== "release-403"
    ) {
      this.entry = old;
      return;
    }
    // Survive eviction mid-download. Only success earns the full daily interval.
    const next = now + (old?.issue ? 6 : 1) * hours;
    this.entry = { next, issue: "interrupted" };
    await this.store.put(storageKey, this.entry);
    try {
      const snapshot = await download(this.fetcher, now);
      this.entry = {
        next: Math.min(now + 24 * hours, snapshot.updated + 36 * hours),
        snapshot,
      };
    } catch (err) {
      this.entry =
        err instanceof SourceFailure
          ? { next: Math.max(next, err.retryAt), issue: err.message }
          : { next, issue: "network" };
    }
    await this.store.put(storageKey, this.entry);
  }
  async forRoster(raw: unknown, team: Code, teamId: number) {
    const candidates = (
      raw as {
        data: {
          id: number;
          team_id: number;
          name: string;
        }[];
      }
    ).data;
    const names = new Map<string, number>();
    const ids = new Set<number>();
    for (const row of candidates) {
      if (row.team_id !== teamId) continue;
      if (!Number.isSafeInteger(row.id) || row.id <= 0 || ids.has(row.id))
        return;
      ids.add(row.id);
      const name = normalizedName(row.name);
      if (name) names.set(name, names.has(name) ? 0 : row.id);
    }
    const matches = await Promise.all(
      [...names]
        .filter(([, id]) => id > 0)
        .map(async ([name, id]) => ({
          id,
          key: await fingerprint(team, name),
        })),
    );
    // Check the current index even when serving a cached roster.
    return () => {
      const snapshot = this.entry?.snapshot;
      if (!snapshot || !this.entry) return;
      const expires = Math.min(this.entry.next, snapshot.updated + 36 * hours);
      if (Date.now() >= expires) return;
      const marked = matches
        .filter((m) => snapshot.keys.includes(m.key))
        .map((m) => m.id);
      if (marked.length && marked.length <= 3)
        return { ids: marked, updated: snapshot.updated, expires };
    };
  }
}

import {
  type Game,
  normalizedName,
  type Player,
  type RosterPlayer,
  type Side,
  sides,
} from "./model.ts";
// Reuse only details from the current schedule in this tab. A reload starts fresh.
export const details = new Map<string, { expires: number; data: unknown }>();
export type Roster = {
  members: RosterPlayer[];
  twoWay?: ContractLabels;
  pendingContracts?: string;
};
type Included = Partial<
  Record<
    Side,
    {
      data?: Roster;
      error?: string;
      retryAfter?: number;
      seconds: number;
    }
  >
>;
export async function read(
  path: string,
  signal: AbortSignal,
  nameHash?: string,
  game?: Game,
) {
  const start = Date.now();
  const hit = details.get(path);
  if (hit && hit.expires > start)
    return { ok: true, data: hit.data, error: undefined };
  if (hit) details.delete(path);
  let endpoint = path;
  if (game) {
    const needed = sides.filter(
      (team) =>
        (details.get(`games/${game.id}/roster/${team}`)?.expires ?? 0) <=
          start && (rosterFailures.get(game[team].code)?.until ?? 0) <= start,
    );
    if (needed.length)
      endpoint = `games/${game.id}/detail${needed.length === 1 ? `/${needed[0]}` : ""}`;
  }
  const response = await fetch(`/api/${endpoint}`, {
    signal,
    headers: nameHash ? { "X-Player-Name-Hash": nameHash } : {},
  });
  if (response.status === 429)
    return {
      ok: false,
      data: undefined,
      error: "limit",
      retryAfter: Math.max(
        1,
        Number(response.headers.get("Retry-After")) || 60,
      ),
    };
  const { data, error, rosters } = await response.json();
  if (game && rosters && response.ok && !signal.aborted) {
    for (const team of sides) {
      const item = rosters[team];
      if (item?.data && item.seconds > 0)
        details.set(`games/${game.id}/roster/${team}`, {
          expires: start + item.seconds * 1000,
          data: item.data,
        });
    }
  }
  const seconds = Number(response.headers.get("X-Reuse-Seconds"));
  if (response.ok && !signal.aborted && seconds > 0)
    details.set(path, { expires: start + seconds * 1000, data });
  return { ok: response.ok, data, error, rosters };
}
const rosterNames = new Intl.Collator("en", { sensitivity: "base" });
type ContractLabels = { ids: number[]; updated: number; expires: number };
type ExtraRows = {
  added: RosterPlayer[];
  roster: Roster;
};
// Only explicit selection retries a failed roster. Keep the team's cooldown
// across visits in this tab, but prefer a reusable success for this game.
const rosterFailures = new Map<string, { until: number; message: string }>();
export async function rosterRows(
  game: Game,
  team: Side,
  recorded: Player[],
  signal: AbortSignal,
  included?: Included[Side],
): Promise<ExtraRows | string> {
  const path = `games/${game.id}/roster/${team}`;
  const code = game[team].code;
  const failed = rosterFailures.get(code);
  const now = Date.now();
  if (failed && failed.until <= now) rosterFailures.delete(code);
  else if (failed && (details.get(path)?.expires ?? 0) <= now)
    return failed.message;
  function failure(message: string, seconds = 30) {
    if (!signal.aborted)
      rosterFailures.set(code, { until: Date.now() + seconds * 1000, message });
    return message;
  }
  try {
    const response = included
      ? { ...included, ok: !!included.data }
      : await read(path, signal);
    if (response.error === "limit")
      return failure(
        "ロスターの取得上限です。時間をおいてチーム名を再選択してください。",
        response.retryAfter,
      );
    if (!response.ok) throw Error("roster");
    const members: RosterPlayer[] = response.data.members;
    const extra = members
      // An unidentified opponent can rule out a duplicate, never establish identity.
      .filter(
        (p) =>
          !recorded.some(
            (row) =>
              row.id === p.id ||
              (row.id === null &&
                normalizedName(row.name) === normalizedName(p.name)),
          ),
      )
      .sort((a, b) => rosterNames.compare(a.name, b.name) || a.id - b.id);
    return { added: extra, roster: response.data };
  } catch {
    return failure(
      "ロスターを取得できませんでした。少し待ってチーム名を再選択してください。",
    );
  }
}

// A cold DO can forget the game. Keep verified, unexpired rosters only if the matchup still agrees.
export async function loadSchedule(
  date: string,
  signal: AbortSignal,
  recovering?: Game,
) {
  const saved =
    recovering &&
    sides.map((team) => {
      const path = `games/${recovering.id}/roster/${team}`;
      return { path, entry: details.get(path) };
    });

  details.clear();
  const response = await read(`games/${date}`, signal);
  if (signal.aborted || !response.ok || !recovering) return response;
  const match = (response.data as Game[]).find((g) => g.id === recovering.id);
  if (
    match?.box &&
    sides.every((team) => match[team].code === recovering[team].code)
  ) {
    const now = Date.now();
    for (const { path, entry } of saved ?? []) {
      if (!entry || entry.expires <= now) continue;
      const { twoWay } = entry.data as { twoWay?: ContractLabels };
      if (twoWay && twoWay.expires > now) details.set(path, entry);
    }
  }

  return response;
}
// Only a user action may resolve a previously pending pair of rosters.
export function checkContracts(g: Game, signal: AbortSignal) {
  const pending = sides.flatMap((team) => {
    const entry = details.get(`games/${g.id}/roster/${team}`);
    if (!entry || entry.expires <= Date.now()) return [];
    const roster = entry.data as Roster;
    return roster.pendingContracts
      ? [{ entry, roster, ref: roster.pendingContracts }]
      : [];
  });
  if (!pending.length) return;
  return read(`games/${g.id}/contracts`, signal)
    .then(({ ok, data }) => {
      if (signal.aborted || !ok) return;
      for (const { entry, roster, ref } of pending) {
        if (entry.expires > Date.now()) roster.twoWay = data[ref];
        delete roster.pendingContracts;
      }
    })
    .catch(() => {});
}

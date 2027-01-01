import {
  type Game,
  normalizedName,
  type Player,
  type RosterPlayer,
  type Side,
  sides,
} from "./model.ts";
// このタブで現在の日程に属する詳細だけを再利用する。再読み込み時には引き継がない。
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
  {
    nameHash,
    game,
    recheck,
  }: {
    nameHash?: string;
    game?: Game;
    recheck?: boolean;
  } = {},
) {
  const start = Date.now();
  const hit = details.get(path);
  // 照合の復旧時はタブ内の値だけを飛ばし、Worker のキャッシュは再利用する。
  if (!recheck && hit && hit.expires > start)
    return { ok: true, data: hit.data, error: undefined };
  if (hit && hit.expires <= start) details.delete(path);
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
  return { ok: response.ok, status: response.status, data, error, rosters };
}
const rosterNames = new Intl.Collator("en", { sensitivity: "base" });
type ContractLabels = { ids: number[]; updated: number; expires: number };
type ExtraRows = {
  added: RosterPlayer[];
  roster: Roster;
};
// 取得に失敗したロスターは明示的な選択時だけ再試行する。同じタブで再訪しても
// チームごとの待機時間を守り、その試合で再利用できる成功結果があれば優先する。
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
      // 相手側で ID 不明の選手は重複を避けるためにだけ使い、本人確認の根拠にしない。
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

// 再起動した DO が試合を保持していない場合、対戦カードが一致すれば検証済みで有効なロスターだけを残す。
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
// 照合待ちだった両チームのロスターは、利用者の操作時だけ再確認する。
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

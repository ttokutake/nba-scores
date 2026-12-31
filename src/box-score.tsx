import { useEffect, useEffectEvent, useRef, useState } from "react";
import { checkContracts, type Roster, read, rosterRows } from "./api.ts";
import { Notice } from "./common.tsx";
import {
  type Game,
  japan,
  normalizedName,
  type Player,
  type Players,
  type RosterPlayer,
  type Side,
  sides,
  teams,
} from "./model.ts";
import { PlayerProfile } from "./profile.tsx";
import { GameCells, GameColumns, ratioStyle, StatHeaders } from "./stats.tsx";

type Extra = Awaited<ReturnType<typeof rosterRows>>;
type Selection = { box: Players; side: Side; extra?: Extra };
type Props = {
  game: Game;
  date: string;
  recover: boolean;
  retry: (game?: Game) => void;
};

function activeContracts(rows: (Player | RosterPlayer)[], roster?: Roster) {
  const labels = roster?.twoWay;
  if (
    !labels ||
    !Array.isArray(labels.ids) ||
    labels.ids.length > 3 ||
    !Number.isFinite(labels.updated) ||
    labels.updated > Date.now() ||
    !(labels.expires > Date.now()) ||
    labels.expires - labels.updated > 36 * 3600_000
  )
    return;
  const ids = new Set<number>();
  for (const p of rows) {
    if (!p.id || !labels.ids.includes(p.id)) continue;
    const member = roster.members.find((m) => m.id === p.id);
    const name = normalizedName(p.name);
    if (
      member &&
      normalizedName(member.name) === name &&
      rows.filter((row) => normalizedName(row.name) === name).length === 1
    )
      ids.add(p.id);
  }
  if (ids.size)
    return { ids, updated: labels.updated, expires: labels.expires };
}

function status(p: Player | RosterPlayer) {
  if (!("dnp" in p)) return "現ロスター・試合記録なし";
  return p.dnp
    ? "欠場"
    : p.starter == null
      ? "先発不明"
      : p.starter
        ? "先発"
        : "先発以外";
}
function PlayerTable({
  game,
  date,
  selection,
}: {
  game: Game;
  date: string;
  selection: Selection;
}) {
  const { side, extra, box } = selection;
  const players = box[side];
  const additions = typeof extra === "string" ? undefined : extra;
  const rows = [...players, ...(additions?.added ?? [])];
  const [profile, setProfile] = useState<string>();
  const [, setExpired] = useState(0);
  const contracts = activeContracts(rows, additions?.roster);
  const expiry = contracts?.expires;
  useEffect(() => {
    if (!expiry) return;
    const timer = setTimeout(
      () => setExpired(expiry),
      Math.max(0, expiry - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [expiry]);
  useEffect(() => {
    const pop = () => setProfile(history.state?.profile);
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  const selected = rows.find((p) => p.id && String(p.id) === profile);
  function open(id: number) {
    history.pushState({ profile: String(id) }, "");
    setProfile(String(id));
  }
  return (
    <>
      {typeof extra === "string" && (
        <small className="roster-notice" role="status">
          {extra}
        </small>
      )}
      <section
        id="stats"
        aria-label="選手成績の横スクロール"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: Arrow keys scroll this table.
        tabIndex={0}
        style={ratioStyle(players)}
      >
        {players.length ? (
          <table className="players" aria-label="選手成績">
            <GameColumns />
            <thead>
              <tr>
                <th>選手</th>
                <th aria-label="POS ポジション">POS</th>
                <StatHeaders />
              </tr>
            </thead>
            <tbody>
              {rows.map((p, i) => {
                const { id, name } = p;
                const player = "dnp" in p ? p : undefined;
                const marked = id && contracts?.ids.has(id);
                const starter = player && !player.dnp && player.starter;
                return (
                  <tr
                    key={id ?? `${name}-${i}`}
                    className={player ? undefined : "roster"}
                  >
                    <th
                      scope="row"
                      aria-label={`${marked ? "現在の2-way契約、" : ""}${name}（${status(p)}）`}
                      className={[starter && "starter", marked && "two-way"]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      {id && id <= 9999999999 && name.trim() ? (
                        <button
                          type="button"
                          className="player-name"
                          data-player={id}
                          aria-haspopup="dialog"
                          onClick={() => open(id)}
                        >
                          {name}
                        </button>
                      ) : (
                        name || "–"
                      )}
                    </th>
                    {player ? (
                      <>
                        <td>{player.dnp ? "-" : (player.position ?? "—")}</td>
                        <GameCells row={player} />
                      </>
                    ) : (
                      Array.from({ length: 12 }, (_, column) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: Fixed empty stat columns.
                        <td key={column}>-</td>
                      ))
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p>選手成績は未配信です。</p>
        )}
      </section>
      {contracts && (
        <small className="contracts">
          2W は現在の2-way契約（試合当時とは限りません）
          <br />
          CSV {japan(new Date(contracts.updated)).slice(0, 10)} 更新 ·{" "}
          <a href="https://github.com/sportsdataverse/sportsdataverse-data/releases/tag/nba_stats_rosters">
            SportsDataverse
          </a>{" "}
          加工 ·{" "}
          <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>
        </small>
      )}
      {selected?.id && (
        <PlayerProfile
          key={selected.id}
          id={selected.id}
          name={selected.name.trim()}
          date={date}
          game={game.id}
          team={side}
          roster={!("dnp" in selected)}
        />
      )}
    </>
  );
}

export function BoxScore({ game, date, recover, retry }: Props) {
  const [selection, setSelection] = useState<Selection>();
  const [error, setError] = useState<string>();
  const select = useRef<((side: Side) => void) | null>(null);
  const recoverGame = useEffectEvent(() => retry(game));
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let checking = checkContracts(game, signal);
    async function load() {
      const result = await read(
        `games/${game.id}/players`,
        signal,
        undefined,
        game,
      );
      if (signal.aborted) return;
      if (!result.ok) {
        if (recover && result.error === "game") recoverGame();
        else setError(result.error ?? "network");
        return;
      }
      const box: Players = result.data;
      const recorded = [...box.home, ...box.away];
      const rosters: Partial<Record<Side, Promise<Extra>>> = {};
      function roster(side: Side, included = false) {
        const request = rosterRows(
          game,
          side,
          recorded,
          signal,
          included ? result.rosters[side] : undefined,
        );
        rosters[side] = request;
        request.then((extra) => {
          if (typeof extra === "string") delete rosters[side];
        });
        return request;
      }
      for (const side of sides) if (result.rosters?.[side]) roster(side, true);
      function show(side: Side) {
        const current = { side, box };
        setSelection(current);
        if (!box[side].length || box[side].some((p) => p.id === null)) return;
        const request = rosters[side] ?? roster(side);
        request.then((extra) => {
          if (signal.aborted) return;
          const populated = { ...current, extra };
          setSelection((prev) => (prev === current ? populated : prev));
          if (
            checking &&
            typeof extra !== "string" &&
            extra.roster.pendingContracts
          ) {
            checking.then(() => {
              if (!signal.aborted)
                setSelection((prev) =>
                  prev === populated ? { ...populated } : prev,
                );
            });
          }
        });
      }
      // Both sides share one pending check on re-entry or explicit team selection.
      select.current = (side) => {
        checking ??= checkContracts(game, signal);
        show(side);
      };
      show("home");
    }
    load().catch(() => {
      if (!signal.aborted) setError("network");
    });
    return () => controller.abort();
  }, [game, recover]);
  if (!selection) return <Notice code={error} retry={() => retry()} />;
  return (
    <>
      <div className="switch">
        {sides.map((side) => (
          <button
            key={side}
            type="button"
            data-side={side}
            aria-pressed={selection.side === side}
            onClick={() => select.current?.(side)}
          >
            {teams[game[side].code]}
          </button>
        ))}
      </div>
      <PlayerTable game={game} date={date} selection={selection} />
    </>
  );
}

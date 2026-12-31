import { useEffect, useEffectEvent, useState } from "react";
import { createRoot } from "react-dom/client";
import { loadSchedule, read } from "./api.ts";
import { BoxScore } from "./box-score.tsx";
import { Logo, Notice, TeamName } from "./common.tsx";
import {
  dateRange,
  type Game,
  japan,
  type Side,
  shift,
  sides,
  type Table,
  teams,
  validDay,
} from "./model.ts";
import { stat } from "./stats.tsx";

const today = () => japan().slice(0, 10);
const dayName = (date: string) => "日月火水木金土"[new Date(date).getUTCDay()];
const label = (date: string) =>
  `${date.slice(0, 4)}年${+date.slice(5, 7)}月${+date.slice(8)}日（${dayName(date)}）`;
function Calendar({
  date,
  choose,
}: {
  date: string;
  choose: (date: string) => void;
}) {
  const { min, max } = dateRange();
  const button = (day: string) => ({
    "data-day": day,
    disabled: day < min || day > max,
    onClick: () => choose(day),
  });
  return (
    <section className="calendar">
      <div className="dates">
        <button type="button" {...button(shift(date, -1))} aria-label="前日">
          ‹
        </button>
        <label>
          {label(date)}{" "}
          <svg
            width="16"
            height="16"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            aria-hidden="true"
          >
            <rect x="2" y="4" width="16" height="14" rx="2" />
            <path d="M2 9H18M6 1V7M14 1V7" />
          </svg>
          <input
            type="date"
            aria-label="日付を選択"
            min={min}
            max={max}
            value={date}
            onChange={(e) => choose(e.target.value)}
          />
        </label>
        <button type="button" {...button(shift(date, 1))} aria-label="翌日">
          ›
        </button>
      </div>
      <div className="week">
        {Array.from({ length: 7 }, (_, i) => shift(date, i - 3)).map((d) => (
          <button
            key={d}
            type="button"
            {...button(d)}
            aria-label={label(d)}
            aria-pressed={d === date}
            className={d === today() ? "today" : ""}
          >
            <small>{dayName(d)}</small>
            {+d.slice(8)}
          </button>
        ))}
      </div>
    </section>
  );
}

function Match({ game: g, list = false }: { game: Game; list?: boolean }) {
  const club = (s: Side) => (
    <span className="team">
      <Logo src={g[s].logo} />
      <span>
        <b>{g[s].code}</b>
        <TeamName code={g[s].code} />
      </span>
    </span>
  );
  const score =
    g.home.score !== null ||
    g.away.score !== null ||
    g.live ||
    g.status.endsWith("終了");
  return (
    <span className="match">
      {club("home")}
      <span className="center">
        {list && score && <small>{g.time} 開始</small>}
        {score ? (
          <strong>
            {stat(g.home.score)} <i>–</i> {stat(g.away.score)}
          </strong>
        ) : list ? (
          <strong>{g.time}</strong>
        ) : null}{" "}
        <small className={g.live ? "live" : ""}>{g.status}</small>
      </span>
      {club("away")}
    </span>
  );
}

function Periods({ game: g }: { game: Game }) {
  const size = Math.max(g.home.periods.length, g.away.periods.length);
  if (!size) return null;
  const periods = Array.from({ length: Math.max(4, size) }, (_, i) => i);
  return (
    <div className="period">
      <table aria-label="クォーター別得点">
        <thead>
          <tr>
            <th />
            {periods.map((i) => (
              <th key={i}>{i < 4 ? `${i + 1}Q` : `延${i - 3}`}</th>
            ))}
            <th>合計</th>
          </tr>
        </thead>
        <tbody>
          {sides.map((s) => (
            <tr key={s}>
              <th>{g[s].code}</th>
              {periods.map((i) => (
                <td key={i}>{stat(g[s].periods[i])}</td>
              ))}
              <td>{stat(g[s].score)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Standings({ rows }: { rows: Table["east"] }) {
  if (!rows.length) return <p>順位は未配信です。</p>;
  return (
    <>
      {rows.length !== 15 && <p>一部のチームが未配信です。</p>}
      <table className="rank">
        <thead>
          <tr>
            <th>順位</th>
            <th>チーム</th>
            <th>勝</th>
            <th>敗</th>
            <th>勝率</th>
            <th>ゲーム差</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.code}>
              <td>{r.rank}</td>
              <th>
                <span className="rank-team">
                  <Logo src={r.logo} />
                  <span>
                    {teams[r.code]}
                    <small>
                      {r.last && `直近 ${r.last}`} {r.streak}
                    </small>
                  </span>
                </span>
              </th>
              <td>{stat(r.w)}</td>
              <td>{stat(r.l)}</td>
              <td>{r.pct?.toFixed(3).replace(/^0/, "") ?? "–"}</td>
              <td>{stat(r.gb)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
function route(date: string) {
  const game = location.hash.match(/^#games\/(20\d\d-\d\d-\d\d)\/(\d+)$/);
  return {
    rank: location.hash === "#standings",
    date: game && validDay(game[1]) ? game[1] : date,
    id: game ? Number(game[2]) : null,
  };
}
type Page = ReturnType<typeof route> & { refresh?: boolean; recovering?: Game };
function App() {
  const [page, setPage] = useState<Page>(() => route(today()));
  const [conference, setConference] = useState<"east" | "west">("west");
  const [games, setGames] = useState<Game[]>();
  const [table, setTable] = useState<Table>();
  const [error, setError] = useState<string>();
  const { date, rank, id } = page;
  const tab = rank ? "standings-tab" : "games-tab";
  const game = games?.find((g) => g.id === id);
  function navigate(next: Page) {
    if (next.refresh && next.rank) setTable(undefined);
    if (date !== next.date || (!next.rank && next.refresh)) setGames(undefined);
    setError(undefined);
    setPage(next);
  }
  const onHash = useEffectEvent(() => {
    window.scrollTo(0, 0);
    navigate(route(date));
  });
  useEffect(() => {
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    if (rank ? table : games) return;
    const controller = new AbortController();
    const { signal } = controller;
    const result = rank
      ? read("standings", signal)
      : loadSchedule(date, signal, page.recovering);
    result
      .then((response) => {
        if (signal.aborted) return;
        if (!response.ok) setError(response.error ?? "network");
        else if (rank) setTable(response.data);
        else setGames(response.data);
      })
      .catch(() => {
        if (!signal.aborted) setError("network");
      });
    return () => controller.abort();
  }, [page, games, table, date, rank]);
  function choose(day: string) {
    if (!validDay(day)) return;
    history.replaceState(null, "", "#games");
    setGames(undefined);
    navigate(route(day));
  }
  const retry = (recovering?: Game) =>
    navigate({ ...page, refresh: true, recovering });
  const pending = (
    <Notice
      code={error}
      retry={() => retry()}
      conference={rank ? conference : undefined}
    />
  );
  return (
    <>
      <main
        id="app"
        className="wrap"
        aria-label={id !== null ? "試合詳細" : undefined}
        aria-labelledby={id === null ? tab : undefined}
      >
        {rank ? (
          <>
            <div className="standings-info">
              {table && (
                <>
                  <span>{table.season}</span>
                  {table.updated && (
                    <time dateTime={`${table.updated}+09:00`}>
                      {table.updated.replace("T", " ")} 更新
                    </time>
                  )}
                </>
              )}
            </div>
            <div className="switch">
              {(["west", "east"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  data-conf={c}
                  aria-pressed={c === conference}
                  onClick={() => setConference(c)}
                >
                  {c === "west" ? "ウェスタン" : "イースタン"}
                </button>
              ))}
            </div>
            <div id="content" aria-live="polite">
              {table ? <Standings rows={table[conference]} /> : pending}
            </div>
          </>
        ) : game ? (
          <>
            <section className="detail">
              <p>
                {label(date)}　{game.time} 開始
              </p>
              <Match game={game} />
              {game.venue.trim() && <p>{game.venue}</p>}
              <Periods game={game} />
            </section>
            <section id="box" aria-label="選手成績" aria-live="polite">
              {game.box ? (
                <BoxScore
                  key={game.id}
                  game={game}
                  date={date}
                  recover={!page.refresh}
                  retry={retry}
                />
              ) : (
                <p>選手成績は未配信です。</p>
              )}
            </section>
          </>
        ) : (
          <>
            {id === null && <Calendar date={date} choose={choose} />}
            <div id="content" aria-live="polite">
              {!games ? (
                pending
              ) : id !== null ? (
                <p>指定された試合が見つかりません。</p>
              ) : games.length ? (
                games.map((g) => (
                  <a
                    key={g.id}
                    className="game"
                    href={`#games/${date}/${g.id}`}
                  >
                    <Match game={g} list />
                  </a>
                ))
              ) : (
                <p>この日の試合はありません。</p>
              )}
            </div>
          </>
        )}
      </main>
      <nav aria-label="メイン">
        <div className="wrap">
          <a
            id="games-tab"
            href="#games"
            aria-current={!rank && id === null ? "page" : false}
          >
            日程・結果
          </a>
          <a
            id="standings-tab"
            href="#standings"
            aria-current={rank ? "page" : false}
          >
            順位表
          </a>
        </div>
      </nav>
    </>
  );
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { details, read } from "./api.ts";
import { addHistory, type SeasonLine } from "./career.ts";
import { Loading, Notice, TeamName } from "./common.tsx";
import { portrait, wikiPlayer } from "./commons.ts";
import { draftPick } from "./draft.ts";
import { nameDigest } from "./identity.ts";
import {
  type Game,
  normalizedName,
  type Profile,
  type RosterPlayer,
  type Side,
} from "./model.ts";
import {
  GameCells,
  GameColumns,
  ratioStyle,
  Seasons,
  StatHeaders,
} from "./stats.tsx";

type Photo = NonNullable<Awaited<ReturnType<typeof portrait>>>;
type Draft = ReturnType<typeof draftPick>;
type Props = RosterPlayer & {
  team: Side;
  game: Game;
  date: string;
  roster: boolean;
};
type Media = {
  person?: { qid: string; nba: string };
  playIn?: { refs: string[]; revision: number };
  photo?: Photo;
  draft?: Draft;
  files: string[];
};
async function mediaFor(
  p: Profile,
  signal: AbortSignal,
): Promise<Media | undefined> {
  // プロフィールを共有できない場合やキャッシュから消えた場合も、従来の直接照会を利用できる。
  if (details.get(`players/${p.id}`)?.data === p) {
    const result = await read(`players/${p.id}/media`, signal, {
      nameHash: await nameDigest(p.name),
    });
    if (result.ok) {
      const { person, photo, playIn } = result.data;
      return {
        person,
        playIn,
        photo,
        draft: person ? draftPick(person.qid) : undefined,
        files: [],
      };
    }
    if (result.error !== "media-miss") return;
  }
  const info = await wikiPlayer(p.name, signal, p.birthDate);
  if (info) return { ...info, photo: undefined, playIn: undefined };
}
function Wikipedia({
  revision,
  children,
}: {
  revision: number;
  children: string;
}) {
  return (
    <a
      href={`https://en.wikipedia.org/w/index.php?oldid=${revision}`}
      target="_blank"
      rel="noreferrer"
    >
      {children}
    </a>
  );
}
function License({ label }: { label: string }) {
  return (
    <a
      href="https://creativecommons.org/licenses/by-sa/4.0/"
      target="_blank"
      rel="noreferrer"
      aria-label={`${label}の CC BY-SA 4.0`}
    >
      CC BY-SA 4.0
    </a>
  );
}
function Recent({ rows }: { rows: Profile["recent"] }) {
  return (
    <>
      <h2>直近の試合</h2>
      <section
        className="profile-scroll"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: Arrow keys scroll this table.
        tabIndex={0}
        aria-label="直近の試合の横スクロール"
      >
        <table
          className="players recent"
          style={ratioStyle(rows, true)}
          aria-label="直近の試合"
        >
          <GameColumns recent />
          <thead>
            <tr>
              <th aria-label="日付と対戦相手・勝敗">対戦</th>
              <StatHeaders view="recent" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.day}>
                <th
                  scope="row"
                  aria-label={`${r.day} ${r.opponent ?? "–"} ${r.result}${r.dnp ? " 欠場" : ""}`}
                >
                  <time dateTime={r.day}>
                    {r.day.slice(5).replace("-", "/")}
                  </time>
                  <small>
                    {r.opponent ?? "–"} {r.result}
                    {r.dnp ? " 欠場" : ""}
                  </small>
                </th>
                <GameCells row={r} recent />
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
function ProfileContent({ profile: p }: { profile: Profile }) {
  const [seasons, setSeasons] = useState<SeasonLine[]>(p.seasons);
  const [revision, setRevision] = useState<number>();
  const [piSource, setPiSource] = useState<number>();
  const [draft, setDraft] = useState<Draft>();
  const [photo, setPhoto] = useState<Photo>();
  const [status, setStatus] = useState<
    "読み込み中…" | "No image" | "読み込み失敗" | "ready"
  >("読み込み中…");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const lookup = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
    const failed = () => {
      if (!signal.aborted) setStatus("読み込み失敗");
    };
    async function load() {
      const info = await mediaFor(p, lookup);
      if (!info || lookup.aborted) return failed();
      setDraft(info.draft);
      if (info.person) {
        let rows = p.seasons;
        const match = info.playIn;
        if (
          match &&
          Array.isArray(match.refs) &&
          Number.isSafeInteger(match.revision)
        ) {
          rows = p.seasons.map((row) =>
            row.splitRef && match.refs.includes(row.splitRef)
              ? { ...row, playIn: true }
              : row,
          );
          if (rows.some((row, i) => row !== p.seasons[i])) {
            setSeasons(rows);
            setPiSource(match.revision);
          }
        }
        // 補完用の分割ファイルがなくても、今季の成績と画像は表示する。
        addHistory(info.person, rows)
          .then((history) => {
            if (!history || signal.aborted) return;
            setSeasons(history.seasons);
            setRevision(history.revision);
          })
          .catch(() => {});
      }
      const image = info.files.length
        ? await portrait(info.files, lookup)
        : info.photo;
      if (lookup.aborted) return failed();
      if (image) setPhoto(image);
      else setStatus("No image");
    }
    load().catch(failed);
    return () => controller.abort();
  }, [p]);
  const basic = [p.jersey ? `#${p.jersey}` : "", p.position]
    .filter(Boolean)
    .join(" · ");
  const bio = [p.height ? `${p.height}cm` : "", p.weight ? `${p.weight}kg` : ""]
    .filter(Boolean)
    .join(" / ");
  const credited = status === "ready" && photo;
  const pi = seasons.some((row) => row.playIn);
  return (
    <>
      <div className="bio">
        <div>
          {p.team && (
            <b>
              <TeamName code={p.team} />
            </b>
          )}
          {basic && <b>{basic}</b>}
          {bio && <p>{bio}</p>}
          {p.birthDate && (
            <p>
              <small>生年月日</small>
              <time dateTime={p.birthDate}>
                {p.birthDate.replaceAll("-", "/")}
              </time>
              <span>（{p.age}歳）</span>
            </p>
          )}
          {p.birthPlace && (
            <p>
              <small>出生地</small>
              {p.birthPlace}
            </p>
          )}
          {p.country && (
            <p>
              <small>出身国</small>
              {p.country}
            </p>
          )}
          <div
            className="draft"
            aria-describedby={draft ? "draft-credit" : undefined}
          >
            {draft && (
              <>
                <small>ドラフト</small>
                {draft.year}年 {draft.round}巡目 <br />
                全体{draft.pick}位<span>（{draft.team}指名）</span>
              </>
            )}
          </div>
        </div>
        <div className="portrait">
          {!credited && (
            <>
              <svg
                aria-hidden="true"
                viewBox="0 0 64 64"
                width="56"
                height="56"
                fill="currentColor"
              >
                <circle cx="32" cy="21" r="12" />
                <path d="M8 56a24 19 0 0 1 48 0Z" />
              </svg>
              <small>
                {status === "読み込み中…" ? (
                  <Loading label="選手写真を読み込み中…" />
                ) : (
                  status
                )}
              </small>
            </>
          )}
          {photo && (
            <img
              hidden={!credited}
              referrerPolicy="no-referrer"
              alt={p.name}
              aria-describedby={credited ? "photo-credit" : undefined}
              src={photo.url}
              onLoad={() => setStatus("ready")}
              onError={() => {
                setPhoto(undefined);
                setStatus("読み込み失敗");
              }}
            />
          )}
        </div>
      </div>
      <div className="season-section">
        <Seasons rows={seasons} />
      </div>
      {p.recent.length > 0 && <Recent rows={p.recent} />}
      {!seasons.length && !p.recent.length && (
        <p className="no-stats">成績は未配信です。</p>
      )}
      {(pi || draft || revision || credited) && (
        <footer role="contentinfo" aria-label="出典とライセンス">
          {pi && (
            <p id="play-in-credit">
              PI（プレーイン）は英語版Wikipedia寄稿者の
              <Wikipedia revision={1393218719}>大会表</Wikipedia>
              {piSource && (
                <>
                  ・<Wikipedia revision={piSource}>選手のPO成績表</Wikipedia>
                </>
              )}
              を加工して区分 · <License label="PI区分" />
            </p>
          )}
          {draft && (
            <p id="draft-credit">
              ドラフト情報は
              <Wikipedia revision={draft.revision}>
                英語版Wikipedia寄稿者
              </Wikipedia>
              の指名表を加工 · <License label="ドラフトデータ" />
            </p>
          )}
          {revision && (
            <p id="career-credit">
              過年度成績は
              <Wikipedia revision={revision}>英語版Wikipedia寄稿者</Wikipedia>
              の成績表を加工（※の行） · <License label="過年度成績" />
            </p>
          )}
          {credited && (
            <p id="photo-credit">
              画像は
              <a rel="noreferrer" target="_blank" href={credited.source}>
                Wikimedia Commons
              </a>
              より · {credited.author} ·{" "}
              <a
                rel="noreferrer"
                target="_blank"
                href={credited.terms}
                aria-label={`画像の ${credited.license}`}
              >
                {credited.license}
              </a>
            </p>
          )}
        </footer>
      )}
    </>
  );
}
export function PlayerProfile({ id, name, game, date, roster, team }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [p, setProfile] = useState<Profile>();
  const [error, setError] = useState<string>();
  const [retryAfter, setRetryAfter] = useState(0);
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  useEffect(() => {
    if (!retryAfter) return;
    // 月末までの長い待機もブラウザのタイマー上限を超えないようにする。
    const seconds = Math.min(retryAfter, 86400);
    const timer = window.setTimeout(
      () => setRetryAfter(retryAfter - seconds),
      seconds * 1000,
    );
    return () => window.clearTimeout(timer);
  }, [retryAfter]);
  useEffect(() => {
    if (error) return;
    const controller = new AbortController();
    const { signal } = controller;
    const matches = (row: { id: number | null; name: string }) =>
      row.id === id && normalizedName(row.name) === normalizedName(name);
    async function load() {
      const nameHash = await nameDigest(name);
      const profile = () => read(`players/${id}`, signal, { nameHash });
      const first = await profile();
      if (signal.aborted || first.status !== 404 || first.error !== "player")
        return first;

      // 照合切れのときだけ掲載元を一度確認する。DO に試合が残っていれば日程は不要。
      const changed = { ok: false, error: "changed", data: undefined };
      const path = `games/${game.id}/${roster ? `roster/${team}` : "players"}`;
      const checkSource = () => read(path, signal, { recheck: true });
      let source = await checkSource();
      if (signal.aborted) return source;
      if (
        source.status === 404 &&
        source.error === (roster ? "route" : "game")
      ) {
        const schedule = await read(`games/${date}`, signal);
        if (signal.aborted || !schedule.ok) return schedule;
        if (
          !schedule.data.some(
            (g: Game) =>
              g.id === game.id && g.box && g[team].code === game[team].code,
          )
        )
          return changed;
        source = await checkSource();
      }
      if (signal.aborted || !source.ok) return source;
      const rows = roster ? source.data.members : source.data[team];
      return rows.some(matches) ? profile() : changed;
    }
    load()
      .then((response) => {
        if (signal.aborted) return;
        if ("retryAfter" in response && response.retryAfter)
          setRetryAfter(response.retryAfter);
        if (!response.ok) setError(response.error ?? "network");
        else if (!matches(response.data)) setError("changed");
        else setProfile(response.data);
      })
      .catch(() => {
        if (!signal.aborted) setError("network");
      });
    return () => controller.abort();
  }, [id, name, date, game, team, roster, error]);
  function retry() {
    setError(undefined);
  }
  return createPortal(
    <dialog
      ref={dialog}
      className="profile"
      aria-labelledby="player-heading"
      onCancel={(e) => {
        e.preventDefault();
        history.back();
      }}
    >
      <header>
        <h1 id="player-heading">{name}</h1>
        <button
          type="button"
          aria-label="閉じる"
          onClick={() => history.back()}
        >
          ×
        </button>
      </header>
      <div className="profile-content" aria-live="polite">
        {p ? (
          <ProfileContent profile={p} />
        ) : error === "changed" || error === "player" ? (
          <p role="alert">
            選手を確認できません。試合を再読み込みしてください。
          </p>
        ) : (
          <Notice code={error} retry={retryAfter ? undefined : retry} />
        )}
      </div>
    </dialog>,
    document.body,
  );
}

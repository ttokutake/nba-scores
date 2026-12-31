import { addHistory, type SeasonLine } from "./career.ts";
import { portrait, wikiPlayer } from "./commons.ts";
import { draftPick } from "./draft.ts";
import { nameDigest } from "./identity.ts";
import {
  type Code,
  codes,
  dateRange,
  type Game,
  type GameLine,
  japan,
  normalizedName,
  type Player,
  type Players,
  type Profile,
  type RosterPlayer,
  type Row,
  type Side,
  shift,
  sides,
  type Table,
  teams,
  validDay,
} from "./model.ts";

function element(selector: string) {
  const node = document.querySelector<HTMLElement>(selector);
  if (!node) throw new Error(`Missing element ${selector}`);
  return node;
}
const app = element("main");
const today = () => japan().slice(0, 10);
const dayName = (date: string) => "日月火水木金土"[new Date(date).getUTCDay()];
const label = (date: string) =>
  `${date.slice(0, 4)}年${+date.slice(5, 7)}月${+date.slice(8)}日（${dayName(date)}）`;
const esc = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const stat = (v: number | null | undefined) => v ?? "–";
let date = today();
let conference: "east" | "west" = "west";
let side: Side = "home";
let games: Game[] | undefined;
let table: Table | undefined;
let request: AbortController;

function calendar() {
  const { min, max } = dateRange();
  const dayButton = (day: string) =>
    `data-day="${day}" ${day < min || day > max ? "disabled" : ""}`;
  const week = Array.from({ length: 7 }, (_, i) => shift(date, i - 3))
    .map(
      (d) =>
        `<button ${dayButton(d)} aria-label="${label(d)}" aria-pressed="${d === date}" class="${d === today() ? "today" : ""}"><small>${dayName(d)}</small>${+d.slice(8)}</button>`,
    )
    .join("");
  return `<section class="calendar"><div class="dates">
 <button ${dayButton(shift(date, -1))} aria-label="前日">‹</button>
 <label>${label(date)} <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="2" y="4" width="16" height="14" rx="2"/><path d="M2 9H18M6 1V7M14 1V7"/></svg><input type="date" aria-label="日付を選択" min="${min}" max="${max}" value="${date}"></label>
 <button ${dayButton(shift(date, 1))} aria-label="翌日">›</button></div>
 <div class="week">${week}</div></section>`;
}
function teamLogo(logo: string | null) {
  return logo
    ? `<img class="logo" src="${esc(logo)}" width="18" height="18" alt="" referrerpolicy="no-referrer" loading="lazy">`
    : "";
}
const teamName = (code: Code) =>
  code === "POR" ? "トレイル<wbr>ブレイザーズ" : teams[code];
function card(g: Game, view: "list" | "detail") {
  const club = (s: Side) => {
    const { code, logo } = g[s];
    return `<span class="team">${teamLogo(logo)}<span><b>${code}</b>${teamName(code)}</span></span>`;
  };
  const score =
    g.home.score !== null ||
    g.away.score !== null ||
    g.live ||
    g.status.endsWith("終了");
  return `<span class="match">${club("home")}<span class="center">
 ${view === "list" && score ? `<small>${g.time} 開始</small>` : ""}
 ${score ? `<strong>${stat(g.home.score)} <i>–</i> ${stat(g.away.score)}</strong>` : view === "list" ? `<strong>${g.time}</strong>` : ""}
 <small class="${g.live ? "live" : ""}">${esc(g.status)}</small></span>${club("away")}</span>`;
}
function periodTable(g: Game) {
  const size = Math.max(g.home.periods.length, g.away.periods.length);
  if (!size) return "";
  const periods = Array.from({ length: Math.max(4, size) }, (_, i) => i);
  const cells = (s: Side) =>
    periods.map((i) => `<td>${stat(g[s].periods[i])}</td>`).join("");
  return `<div class="period"><table aria-label="クォーター別得点"><thead><tr><th></th>${periods.map((i) => `<th>${i < 4 ? `${i + 1}Q` : `延${i - 3}`}</th>`).join("")}<th>合計</th></tr></thead><tbody>${sides.map((s) => `<tr><th>${g[s].code}</th>${cells(s)}<td>${stat(g[s].score)}</td></tr>`).join("")}</tbody></table></div>`;
}
function combinedStat(a: number | null, b: number | null, percent = false) {
  if (a == null && b == null) return null;
  let result = "–";
  if (a != null && b != null && b > 0) {
    result = percent
      ? `${Math.round((a * 100) / b)}%`
      : (Math.round((a * 10) / b) / 10).toFixed(1);
  } else if (percent && a === 0 && b === 0) {
    result = "0%";
  }
  return { fraction: `${stat(a)}/${stat(b)}`, result };
}
const boxKeys = ["fg", "three", "at"] as const;
const recentKeys = ["fg", "three"] as const;
function ratio(p: GameLine, key: (typeof boxKeys)[number]) {
  if (key === "fg") return combinedStat(p.fgm, p.fga, true);
  if (key === "three") return combinedStat(p.tpm, p.tpa, true);
  return combinedStat(p.ast, p.tov);
}
function sizeRatios(stats: HTMLElement, players: GameLine[], recent = false) {
  const keys = recent ? recentKeys : boxKeys;
  const rows = players.filter((p) => !p.dnp);
  for (const key of keys) {
    let fraction = "";
    let result = "–";
    for (const row of rows) {
      const value = ratio(row, key);
      if (!value) continue;
      if (
        value.fraction.length > fraction.length ||
        (value.fraction.length === fraction.length && fraction.includes("–"))
      ) {
        fraction = value.fraction;
      }
      if (value.result.length > result.length) result = value.result;
    }
    const digits = result.split(/[.%]/)[0].length;
    const count = Math.max(2, fraction.length - 1) + digits;
    // Keep both tracks as wide as the longest values on the selected team.
    if (!recent) stats.style.setProperty(`--${key}-fraction`, `"${fraction}"`);
    if (key === "at") {
      stats.style.setProperty("--at-sample", `"${result}"`);
      const spacing = result === "–" ? 1.8 : 2.7;
      stats.style.setProperty(
        "--at-width",
        `max(52px, ${count}ch + ${spacing}em)`,
      );
    } else {
      stats.style.setProperty(`--${key}-sample`, `"${"0".repeat(digits)}%"`);
      stats.style.setProperty(`--${key}-width`, `calc(${count}ch + 2.8em)`);
    }
  }
}
function playerName(p: Pick<Player, "id" | "name">) {
  const name = esc(p.name);
  return p.id && p.id <= 9999999999 && p.name.trim()
    ? `<button class="player-name" data-player="${p.id}" aria-haspopup="dialog">${name}</button>`
    : name || "–";
}
function statHeaders(view: "game" | "season" | "recent" = "game") {
  const season = view === "season";
  const shooting = season ? "成功率" : "成功数／試投数と成功率";
  return `<th>MIN</th><th>PTS</th><th>AST</th><th>REB</th>
    <th aria-label="FG% ${shooting}">FG%</th><th aria-label="3P% ${shooting}">3P%</th>
    ${season ? `<th aria-label="FT% フリースロー成功率">FT%</th>` : ""}
    ${
      view === "recent"
        ? ""
        : `
    <th aria-label="AST/TO ${season ? "アシストとターンオーバーの比率" : "アシスト数／ターンオーバー数と比率"}">AST/TO</th>
    <th aria-label="ORB オフェンスリバウンド">ORB</th><th aria-label="DRB ディフェンスリバウンド">DRB</th>`
    }
    <th aria-label="BLK ブロック">BLK</th><th aria-label="STL スティール">STL</th>`;
}
function gameColumns(recent = false) {
  return `<colgroup><col span="${recent ? 5 : 6}"><col class="fg"><col class="three">${recent ? '<col span="2">' : '<col class="at"><col span="4">'}</colgroup>`;
}
function gameCells(r: GameLine, recent = false) {
  const keys = recent ? recentKeys : boxKeys;
  const values = [
    r.min,
    r.pts,
    r.ast,
    r.reb,
    ...keys.map((key) => {
      const value = ratio(r, key);
      return value
        ? `<span class="ratio ${key}"><span>${value.fraction}</span> | <span>${value.result}</span></span>`
        : "–";
    }),
    ...(recent ? [] : [r.oreb, r.dreb]),
    r.blk,
    r.stl,
  ];
  return values
    .map((value) => `<td>${r.dnp ? "-" : (value ?? "–")}</td>`)
    .join("");
}
function seasonRow(r: SeasonLine) {
  const stages: Record<string, [string, string]> = {
    regular: ["RS", "レギュラーシーズン"],
    playoffs: ["PO", "プレーオフ"],
    preseason: ["PRE", "プレシーズン"],
  };
  const [stage, label] = r.playIn
    ? ["PI", "プレーイン"]
    : Object.hasOwn(stages, r.stage)
      ? stages[r.stage]
      : ["–", "区分不明"];
  const decimal = (n: number | null) =>
    n == null ? "–" : (Math.round(n * 10) / 10).toFixed(1);
  const pct = (n: number | null) => (n == null ? "–" : `${decimal(n)}%`);
  const cells = [
    stat(r.games),
    ...[r.min, r.pts, r.ast, r.reb].map(decimal),
    pct(r.fg),
    pct(r.three),
    pct(r.ft),
    decimal(r.astTo),
    ...[r.oreb, r.dreb, r.blk, r.stl].map(decimal),
  ]
    .map((value) => `<td>${value}</td>`)
    .join("");
  return `<tr><th scope="row">${esc(r.season)}${r.team ? `<small>${esc(r.team)}${r.historical ? '<span aria-describedby="career-credit">※</span>' : ""}</small>` : ""}</th><td aria-label="${label}"><span data-stage="${stage}"${r.playIn ? ' aria-describedby="play-in-credit"' : ""}>${stage}</span></td>${cells}</tr>`;
}
function seasonTable(rows: SeasonLine[]) {
  if (!rows.length) return "";
  return `<h2>シーズン成績 <small>1試合平均</small></h2>
 <div class="profile-scroll" role="region" tabindex="0" aria-label="シーズン成績の横スクロール">
 <table class="seasons" aria-label="シーズン成績 1試合平均"><thead><tr><th>シーズン</th><th>区分</th><th aria-label="GP 出場試合数">GP</th>${statHeaders("season")}</tr></thead><tbody>${rows.map(seasonRow).join("")}</tbody></table></div>`;
}
function profileContent(p: Profile) {
  const basic = [p.jersey ? `#${p.jersey}` : "", p.position]
    .filter(Boolean)
    .map(esc)
    .join(" · ");
  const bio = [p.height ? `${p.height}cm` : "", p.weight ? `${p.weight}kg` : ""]
    .filter(Boolean)
    .join(" / ");
  const recent = p.recent
    .map(
      (r) =>
        `<tr><th scope="row"><time datetime="${r.day}" aria-label="${r.day}">${r.day.slice(5).replace("-", "/")}</time><small>${r.opponent ?? "–"} ${r.result}${r.dnp ? " 欠場" : ""}</small></th>${gameCells(r, true)}</tr>`,
    )
    .join("");
  return `<div class="bio"><div>
 ${p.team ? `<b>${teamName(p.team)}</b>` : ""}${basic ? `<b>${basic}</b>` : ""}${bio ? `<p>${bio}</p>` : ""}
 ${p.birthDate ? `<p><small>生年月日</small><time datetime="${esc(p.birthDate)}">${esc(p.birthDate.replaceAll("-", "/"))}</time><span>（${p.age}歳）</span></p>` : ""}
 ${p.birthPlace ? `<p><small>出生地</small>${esc(p.birthPlace)}</p>` : ""}
 ${p.country ? `<p><small>出身国</small>${esc(p.country)}</p>` : ""}
 <div class="draft"></div>
 </div>
 <div class="portrait">
   <svg aria-hidden="true" viewBox="0 0 64 64" width="56" height="56" fill="currentColor">
     <circle cx="32" cy="21" r="12"/><path d="M8 56a24 19 0 0 1 48 0Z"/>
   </svg>
   <small>読み込み中…</small>
 </div></div>
 <div class="season-section">${seasonTable(p.seasons)}</div>
 ${
   recent
     ? `<h2>直近の試合</h2>
 <div class="profile-scroll" role="region" tabindex="0" aria-label="直近の試合の横スクロール">
 <table class="players recent" aria-label="直近の試合">${gameColumns(true)}<thead><tr><th aria-label="日付と対戦相手・勝敗">対戦</th>${statHeaders("recent")}</tr></thead><tbody>${recent}</tbody></table></div>`
     : ""
 }
 ${!p.seasons.length && !recent ? '<p class="no-stats">成績は未配信です。</p>' : ""}`;
}
const dialog = document.createElement("dialog");
dialog.className = "profile";
dialog.setAttribute("aria-labelledby", "player-heading");
document.body.append(dialog);
let profileRequest: AbortController | undefined;
function hideProfile() {
  profileRequest?.abort();
  dialog.close();
  dialog.replaceChildren();
}
async function mediaFor(p: Profile, signal: AbortSignal) {
  // A non-shareable or evicted profile still supports the original direct lookup.
  if (details.get(`players/${p.id}`)?.data === p) {
    const result = await read(
      `players/${p.id}/media`,
      signal,
      await nameDigest(p.name),
    );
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
function showProfile(button: HTMLButtonElement, recheck = false) {
  const id = button.dataset.player;
  const name = button.textContent?.trim();
  if (!name || !id) return;
  profileRequest?.abort();
  profileRequest = new AbortController();
  const { signal } = profileRequest;
  dialog.innerHTML = `<header><h1 id="player-heading"></h1><button aria-label="閉じる">×</button></header><div class="profile-content" aria-live="polite"><p role="status">読み込み中…</p></div>`;
  element("#player-heading").textContent = name;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  const content = element(".profile-content");
  const matches = (p: Pick<Player, "id" | "name">) =>
    p.id === Number(id) && normalizedName(p.name) === normalizedName(name);
  function unavailable(code: string) {
    if (signal.aborted) return;
    if (code === "changed" || (code === "player" && recheck)) {
      content.innerHTML =
        '<p role="alert">選手を確認できません。試合を再読み込みしてください。</p>';
      return;
    }
    const expired = code === "player";
    content.innerHTML = expired
      ? '<p role="alert">選手の再確認が必要です。<br><button>再確認して開く</button></p>'
      : notice(code, false);
    content
      .querySelector("button")
      ?.addEventListener("click", () => showProfile(button, expired), {
        once: true,
      });
  }
  async function loadProfile() {
    if (recheck) {
      // Restore only the verified source of this row, without replacing the table.
      const game = Number(gameRoute()?.[2]);
      const team = side;
      const schedule = await read(`games/${date}`, signal);
      if (signal.aborted || !schedule.ok) return schedule;
      const changed = { ok: false, error: "changed", data: undefined };
      if (!schedule.data.some((g: Game) => g.id === game && g.box))
        return changed;
      const roster = button.closest("tr.roster");
      const path = `games/${game}/${roster ? `roster/${team}` : "players"}`;
      details.delete(path);
      const source = await read(path, signal);
      if (signal.aborted || !source.ok) return source;
      const rows: (RosterPlayer | Player)[] = roster
        ? source.data.members
        : source.data[team];
      if (!rows.some(matches)) return changed;
    }
    return read(`players/${id}`, signal, await nameDigest(name));
  }
  loadProfile()
    .then((response) => {
      if (signal.aborted) return;
      if (!response.ok) return unavailable(response.error);
      const p: Profile = response.data;
      if (!matches(p)) return unavailable("changed");
      content.innerHTML = profileContent(p);
      const recent = content.querySelector<HTMLElement>(".recent");
      if (recent) sizeRatios(recent, p.recent, true);
      const credits = document.createElement("footer");
      credits.setAttribute("aria-label", "出典とライセンス");
      function playInCredit(revision?: number) {
        const note =
          credits.querySelector("#play-in-credit") ??
          document.createElement("p");
        note.id = "play-in-credit";
        const source = (id: number, title: string) =>
          `<a href="https://en.wikipedia.org/w/index.php?oldid=${id}" target="_blank" rel="noreferrer">${title}</a>`;
        note.innerHTML = `PI（プレーイン）は英語版Wikipedia寄稿者の${source(1393218719, "大会表")}${revision ? `・${source(revision, "選手のPO成績表")}` : ""}を加工して区分 · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer" aria-label="PI区分の CC BY-SA 4.0">CC BY-SA 4.0</a>`;
        credits.append(note);
        if (!credits.isConnected) content.append(credits);
      }
      if (p.seasons.some((row) => row.playIn)) playInCredit();
      const lookup = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
      const photoStatus = element(".portrait small");
      const failed = () => {
        if (!signal.aborted) photoStatus.textContent = "読み込み失敗";
      };
      mediaFor(p, lookup)
        .then((info) => {
          if (!info || lookup.aborted) return null;
          const { draft, files } = info;
          if (draft) {
            const line = element(".bio .draft");
            line.setAttribute("aria-describedby", "draft-credit");
            line.innerHTML = `<small>ドラフト</small>${draft.year}年 ${draft.round}巡目 <br>全体${draft.pick}位<span>（${draft.team}指名）</span>`;
            credits.insertAdjacentHTML(
              "beforeend",
              `<p id="draft-credit">ドラフト情報は<a href="https://en.wikipedia.org/w/index.php?oldid=${draft.revision}" target="_blank" rel="noreferrer">英語版Wikipedia寄稿者</a>の指名表を加工 · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer" aria-label="ドラフトデータの CC BY-SA 4.0">CC BY-SA 4.0</a></p>`,
            );
            content.append(credits);
          }
          if (info.person) {
            let seasons = p.seasons;
            const match = info.playIn;
            if (
              Array.isArray(match?.refs) &&
              Number.isSafeInteger(match.revision)
            ) {
              seasons = p.seasons.map((row) =>
                row.splitRef && match.refs.includes(row.splitRef)
                  ? { ...row, playIn: true }
                  : row,
              );
              const body = content.querySelector(".seasons tbody");
              if (body && seasons.some((row, i) => row !== p.seasons[i])) {
                body.innerHTML = seasons.map(seasonRow).join("");
                playInCredit(match.revision);
              }
            }
            addHistory(info.person, seasons)
              .then((history) => {
                if (!history || signal.aborted) return;
                const section = content.querySelector(".season-section");
                if (!section) return;
                const rows = section.querySelector("tbody");
                if (rows)
                  rows.innerHTML = history.seasons.map(seasonRow).join("");
                else section.innerHTML = seasonTable(history.seasons);
                content.querySelector(".no-stats")?.remove();
                const note = document.createElement("p");
                note.id = "career-credit";
                note.innerHTML = `過年度成績は<a href="https://en.wikipedia.org/w/index.php?oldid=${history.revision}" target="_blank" rel="noreferrer">英語版Wikipedia寄稿者</a>の成績表を加工（※の行） · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer" aria-label="過年度成績の CC BY-SA 4.0">CC BY-SA 4.0</a>`;
                credits.append(note);
                if (!credits.isConnected) content.append(credits);
              })
              .catch(() => {}); // A missing offline chunk must not disrupt the profile.
          }
          if (files.length) return portrait(files, lookup);
          return info.photo;
        })
        .then((photo) => {
          if (signal.aborted) return;
          if (photo === null || lookup.aborted) return failed();
          if (!photo) {
            photoStatus.textContent = "No image";
            return;
          }
          const img = new Image();
          img.referrerPolicy = "no-referrer";
          img.alt = p.name;
          img.onerror = failed;
          img.onload = () => {
            if (signal.aborted) return;
            img.setAttribute("aria-describedby", "photo-credit");
            content.querySelector(".portrait")?.replaceChildren(img);
            const credit = document.createElement("p");
            credit.id = "photo-credit";
            credit.innerHTML = `画像は<a rel="noreferrer" target="_blank" href="${esc(photo.source)}">Wikimedia Commons</a>より · ${esc(photo.author)} · <a rel="noreferrer" target="_blank" href="${esc(photo.terms)}" aria-label="画像の ${esc(photo.license)}">${esc(photo.license)}</a>`;
            credits.append(credit);
            if (!credits.isConnected) content.append(credits);
          };
          img.src = photo.url;
        })
        .catch(failed);
    })
    .catch(() => unavailable("network"));
}
dialog.addEventListener("cancel", (e) => {
  e.preventDefault();
  history.back();
});
dialog.addEventListener("click", (e) => {
  if ((e.target as Element).closest("header button")) history.back();
});
window.addEventListener("popstate", () => {
  if (dialog.open) hideProfile();
  const id = history.state?.profile;
  if (typeof id === "string" && /^\d+$/.test(id)) {
    const button = app.querySelector<HTMLButtonElement>(
      `[data-player="${id}"]`,
    );
    if (button) showProfile(button);
  }
});

function playerTable(box: Players) {
  const rows = box[side]
    .map((p) => {
      const name = esc(p.name);
      const status = p.dnp
        ? "欠場"
        : p.starter == null
          ? "先発不明"
          : p.starter
            ? "先発"
            : "先発以外";
      return `<tr><th scope="row" aria-label="${name}（${status}）" class="${!p.dnp && p.starter ? "starter" : ""}">${playerName(p)}</th>
        <td>${p.dnp ? "-" : esc(p.position ?? "—")}</td>${gameCells(p)}</tr>`;
    })
    .join("");
  return rows
    ? `<table class="players" aria-label="選手成績">${gameColumns()}<thead><tr><th>選手</th><th aria-label="POS ポジション">POS</th>${statHeaders()}</tr></thead><tbody>${rows}</tbody></table>`
    : "<p>選手成績は未配信です。</p>";
}
function standings(t: Table) {
  const rows = t[conference];
  if (!rows.length) return "<p>順位は未配信です。</p>";
  const row = (r: Row) =>
    `<tr><td>${r.rank}</td><th><span class="rank-team">${teamLogo(r.logo)}<span>${teams[r.code]}<small>${r.last ? `直近 ${esc(r.last)}` : ""} ${esc(r.streak)}</small></span></span></th><td>${stat(r.w)}</td><td>${stat(r.l)}</td><td>${r.pct?.toFixed(3).replace(/^0/, "") ?? "–"}</td><td>${stat(r.gb)}</td></tr>`;
  return `${rows.length !== 15 ? "<p>一部のチームが未配信です。</p>" : ""}
 <table class="rank"><thead><tr><th>順位</th><th>チーム</th><th>勝</th><th>敗</th><th>勝率</th><th>ゲーム差</th></tr></thead><tbody>${rows.map(row).join("")}</tbody></table>`;
}
function directory() {
  const start = conference === "east" ? 0 : 15;
  return `<h2>所属チーム</h2><ul>${codes
    .slice(start, start + 15)
    .map((c) => `<li><b>${c}</b>${teams[c]}</li>`)
    .join("")}</ul>`;
}
function notice(code: string, rank: boolean) {
  if (code === "unconfigured")
    return `<section class="notice">
 <svg viewBox="0 0 160 84" width="144" aria-hidden="true" fill="none" stroke="var(--blue)" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round">
 <ellipse cx="79" cy="76" rx="65" ry="5" fill="#e6ebef" stroke="none"/>
 <rect x="78" y="9" width="56" height="37" rx="4" fill="#eef5fa"/><path d="M96 36V23H116V36M90 40L96 62H116L122 40M94 52H118M100 40L106 62L112 40"/>
 <path stroke="var(--accent)" stroke-width="4" d="M87 39H125"/>
 <circle cx="48" cy="56" r="19" fill="#f9c6ce"/><path d="M30 51L66 61M43 74L53 38M32 65Q52 58 39 40M56 73Q43 55 64 47M24 27L31 33M43 19L44 26M20 43L14 41"/>
 </svg>
 <h2>データ接続の準備中です</h2><p>時間をおいてお試しください。</p>
 ${rank ? "" : '<a href="#standings">東西のチームを見る →</a>'}</section>${rank ? directory() : ""}`;
  const message: Record<string, string> = {
    limit: "利用上限に達しました。時間をおいてお試しください。",
    auth: "データ接続に失敗しました。時間をおいてお試しください。",
  };
  return `<p role="alert">${message[code] ?? "データを取得できませんでした。"} <button data-reload>再試行</button></p>`;
}
// Reuse only details from the current schedule in this tab. A reload starts fresh.
const details = new Map<string, { expires: number; data: unknown }>();
type Roster = {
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
async function read(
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
async function load<T>(
  path: string,
  element: HTMLElement,
  show: (value: T, rosters?: Included) => void,
  rank = false,
  recoverGame = false,
  game?: Game,
) {
  const { signal } = request;
  element.innerHTML = '<p role="status">読み込み中…</p>';
  try {
    const body = await read(path, signal, undefined, game);
    if (signal.aborted) return;
    if (body.ok) show(body.data, body.rosters);
    // A sleeping Durable Object may have lost its in-memory game list.
    else if (recoverGame && body.error === "game") render(true, game);
    else element.innerHTML = notice(body.error, rank);
  } catch {
    if (!signal.aborted) element.innerHTML = notice("network", rank);
  }
}

const rosterNames = new Intl.Collator("en", { sensitivity: "base" });
type ContractLabels = { ids: number[]; updated: number; expires: number };
type ExtraRows = {
  html: string;
  added: RosterPlayer[];
  roster: Roster;
};
// Only explicit selection retries a failed roster. Keep the team's cooldown
// across visits in this tab, but prefer a reusable success for this game.
const rosterFailures = new Map<string, { until: number; message: string }>();
async function rosterRows(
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
    const html = extra
      .map((p) => {
        const name = esc(p.name);
        return `<tr class="roster"><th scope="row" aria-label="${name}（現ロスター・試合記録なし）">${playerName(p)}</th>${"<td>-</td>".repeat(12)}</tr>`;
      })
      .join("");
    return { html, added: extra, roster: response.data };
  } catch {
    return failure(
      "ロスターを取得できませんでした。少し待ってチーム名を再選択してください。",
    );
  }
}

function markContracts(
  body: HTMLTableSectionElement,
  players: Player[],
  extra: ExtraRows,
  signal: AbortSignal,
) {
  const labels = extra.roster.twoWay;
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
  const rows = [...players, ...extra.added];
  const marked: HTMLElement[] = [];
  for (const [i, p] of rows.entries()) {
    if (!p.id || !labels.ids.includes(p.id)) continue;
    const member = extra.roster.members.find((m) => m.id === p.id);
    const name = normalizedName(p.name);
    if (
      !member ||
      normalizedName(member.name) !== name ||
      rows.filter((row) => normalizedName(row.name) === name).length !== 1
    )
      continue;
    const cell = body.rows[i]?.cells[0];
    if (!cell) continue;
    cell.classList.add("two-way");
    cell.setAttribute(
      "aria-label",
      `現在の2-way契約、${cell.getAttribute("aria-label")}`,
    );
    marked.push(cell);
  }
  if (!marked.length) return;
  const note = document.createElement("small");
  note.className = "contracts";
  note.innerHTML = `2W は現在の2-way契約（試合当時とは限りません）<br>CSV ${japan(new Date(labels.updated)).slice(0, 10)} 更新 · <a href="https://github.com/sportsdataverse/sportsdataverse-data/releases/tag/nba_stats_rosters">SportsDataverse</a> 加工 · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>`;
  element("#stats").after(note);
  const timer = setTimeout(() => {
    for (const cell of marked) {
      cell.classList.remove("two-way");
      cell.setAttribute(
        "aria-label",
        cell.getAttribute("aria-label")?.replace(/^現在の2-way契約、/, "") ??
          "",
      );
    }
    note.remove();
  }, labels.expires - Date.now());
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
}

function detail(g: Game, recoverGame: boolean) {
  const toggles = sides
    .map(
      (s) =>
        `<button data-side="${s}" aria-pressed="${side === s}">${teams[g[s].code]}</button>`,
    )
    .join("");
  app.innerHTML = `
    <section class="detail">
      <p>${label(date)}　${g.time} 開始</p>
      ${card(g, "detail")}
      ${g.venue.trim() ? `<p>${esc(g.venue)}</p>` : ""}
      ${periodTable(g)}
    </section>
    <section id="box" aria-label="選手成績" aria-live="polite"></section>`;
  const box = element("#box");
  if (!g.box) {
    box.innerHTML = "<p>選手成績は未配信です。</p>";
    return;
  }
  // Check previously pending labels only on re-entry or an explicit selection.
  // Both sides share one lookup. Keep the box and roster deadlines intact.
  const signal = request.signal;
  let checking: Promise<void> | undefined;
  function checkContracts() {
    if (checking) return;
    const pending = sides.flatMap((team) => {
      const entry = details.get(`games/${g.id}/roster/${team}`);
      if (!entry || entry.expires <= Date.now()) return [];
      const roster = entry.data as Roster;
      return roster.pendingContracts
        ? [{ entry, roster, ref: roster.pendingContracts }]
        : [];
    });
    if (!pending.length) return;
    checking = read(`games/${g.id}/contracts`, signal)
      .then(({ ok, data }) => {
        if (signal.aborted || !ok) return;
        for (const { entry, roster, ref } of pending) {
          if (entry.expires > Date.now()) roster.twoWay = data[ref];
          delete roster.pendingContracts;
        }
      })
      .catch(() => {});
  }
  checkContracts();
  load<Players>(
    `games/${g.id}/players`,
    box,
    (data, included) => {
      box.innerHTML = `<div class="switch">${toggles}</div><div id="stats" role="region" aria-label="選手成績の横スクロール" tabindex="0"></div>`;
      const stats = element("#stats");
      const recorded = [...data.home, ...data.away];
      const rosters: Partial<Record<Side, ReturnType<typeof rosterRows>>> = {};
      for (const team of sides) {
        const part = included?.[team];
        if (!part) continue;
        const ready = rosterRows(g, team, recorded, request.signal, part);
        rosters[team] = ready;
        ready.then((extra) => {
          if (typeof extra === "string") delete rosters[team];
        });
      }
      let display: AbortController | undefined;
      const showPlayers = () => {
        display?.abort();
        display = new AbortController();
        const signal = AbortSignal.any([display.signal, request.signal]);
        box.querySelector(".contracts, .roster-notice")?.remove();
        sizeRatios(stats, data[side]);
        stats.innerHTML = playerTable(data);
        const body = stats.querySelector("tbody");
        if (!body || data[side].some((p) => p.id === null)) return;
        const selected = side;
        rosters[selected] ??= rosterRows(g, selected, recorded, request.signal);
        rosters[selected].then((extra) => {
          if (typeof extra === "string") delete rosters[selected];
          if (!body.isConnected || signal.aborted) return;
          if (typeof extra === "string") {
            const note = document.createElement("small");
            note.className = "roster-notice";
            note.setAttribute("role", "status");
            note.textContent = extra;
            stats.before(note);
            return;
          }
          body.insertAdjacentHTML("beforeend", extra.html);
          const mark = () => {
            if (!signal.aborted && body.isConnected)
              markContracts(body, data[selected], extra, signal);
          };
          if (checking && extra.roster.pendingContracts)
            void checking.then(mark);
          else mark();
        });
      };
      showPlayers();
      const buttons = box.querySelectorAll<HTMLButtonElement>("[data-side]");
      for (const button of buttons) {
        button.onclick = () => {
          checkContracts();
          side = button.dataset.side as Side;
          for (const item of buttons)
            item.setAttribute("aria-pressed", String(item === button));
          showPlayers();
        };
      }
    },
    false,
    recoverGame,
    g,
  );
}

const gameRoute = () =>
  location.hash.match(/^#games\/(20\d\d-\d\d-\d\d)\/(\d+)$/);

function render(refresh = false, recovering?: Game) {
  request?.abort();
  request = new AbortController();
  const rank = location.hash === "#standings";
  const route = gameRoute();
  const tab = rank ? "standings-tab" : "games-tab";
  for (const link of document.querySelectorAll("nav a")) {
    link.setAttribute(
      "aria-current",
      !route && link.id === tab ? "page" : "false",
    );
  }
  if (route && validDay(route[1]) && date !== route[1]) {
    date = route[1];
    games = undefined;
  }
  let heading = "";
  if (route) {
    app.removeAttribute("aria-labelledby");
    app.setAttribute("aria-label", "試合詳細");
  } else {
    app.removeAttribute("aria-label");
    app.setAttribute("aria-labelledby", tab);
    heading = rank
      ? `
    <div class="standings-info"></div>
    <div class="switch">
      <button data-conf="west" aria-pressed="${conference === "west"}">ウェスタン</button>
      <button data-conf="east" aria-pressed="${conference === "east"}">イースタン</button>
    </div>`
      : calendar();
  }
  app.innerHTML = `${heading}<div id="content" aria-live="polite"></div>`;
  const content = element("#content");
  if (rank) {
    const showStandings = (value: Table) => {
      table = value;
      element(".standings-info").innerHTML = `
        <span>${esc(value.season)}</span>
        ${value.updated ? `<time datetime="${value.updated}+09:00">${value.updated.replace("T", " ")} 更新</time>` : ""}`;
      content.innerHTML = standings(value);
    };
    if (refresh) table = undefined;
    if (table) showStandings(table);
    else load<Table>("standings", content, showStandings, true);
    return;
  }
  // A cold DO needs the schedule again. Keep only this fixture's rosters
  // until we can check the matchup against the new schedule.
  const saved =
    recovering &&
    sides.map((team) => {
      const path = `games/${recovering.id}/roster/${team}`;
      return { path, entry: details.get(path) };
    });
  const show = (data: Game[]) => {
    games = data;
    if (route) {
      const match = data.find((g) => g.id === Number(route[2]));
      if (
        recovering &&
        match?.box &&
        match.id === recovering.id &&
        sides.every((team) => match[team].code === recovering[team].code)
      ) {
        const now = Date.now();
        for (const { path, entry } of saved ?? []) {
          if (!entry || entry.expires <= now) continue;
          const { twoWay } = entry.data as { twoWay?: ContractLabels };
          if (twoWay && twoWay.expires > now) details.set(path, entry);
        }
      }
      if (match) return detail(match, !refresh);
      content.innerHTML = "<p>指定された試合が見つかりません。</p>";
      return;
    }
    const links = data
      .map(
        (g) => `
      <a class="game" href="#games/${date}/${g.id}">${card(g, "list")}</a>
    `,
      )
      .join("");
    content.innerHTML = links || "<p>この日の試合はありません。</p>";
  };
  if (games && !refresh) show(games);
  else {
    details.clear();
    load<Game[]>(`games/${date}`, content, show);
  }
}

function choose(day: string) {
  if (!validDay(day)) return;
  date = day;
  games = undefined;
  history.replaceState(null, "", "#games");
  render();
}

app.addEventListener(
  "error",
  (event) => {
    if (event.target instanceof HTMLImageElement)
      event.target.classList.add("unavailable");
  },
  true,
);

app.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest("button");
  if (!button) return;
  if (button.dataset.player) {
    history.pushState({ profile: button.dataset.player }, "");
    showProfile(button);
    return;
  }
  if (button.dataset.day) choose(button.dataset.day);
  if (button.hasAttribute("data-reload")) render(true);
  if (button.dataset.conf) {
    conference = button.dataset.conf === "east" ? "east" : "west";
    render();
  }
});
app.addEventListener("change", (event) =>
  choose((event.target as HTMLInputElement).value),
);
window.addEventListener("hashchange", () => {
  side = "home";
  window.scrollTo(0, 0);
  render();
});
render();

import {
  type Code,
  codes,
  type Game,
  japan,
  type Player,
  type Players,
  type Profile,
  type RosterPlayer,
  type Row,
  sides,
  type Table,
  type Team,
} from "../src/model.ts";

import { hasConsistentTotals, markPlayIns } from "./play-in.ts";

type Obj = Record<string, unknown>;
function obj(v: unknown): Obj {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw Error("object");
  return v as Obj;
}
function list(v: unknown): unknown[] {
  if (!Array.isArray(v)) throw Error("list");
  return v;
}
const str = (v: unknown) => (typeof v === "string" ? v.slice(0, 100) : "");
const num = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
function optionalId(v: unknown) {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : null;
}
function id(v: unknown) {
  const value = optionalId(v);
  if (!value) throw Error("id");
  return value;
}
function teamCode(v: unknown) {
  const raw = str(obj(v).abbreviation);
  const aliases: Record<string, Code> = {
    WAS: "WSH",
    GS: "GSW",
    NY: "NYK",
    SA: "SAS",
    NO: "NOP",
    UTAH: "UTA",
    PHO: "PHX",
    BRK: "BKN",
  };
  const code = (aliases[raw] ?? raw) as Code;
  if (!codes.includes(code)) throw Error("team");
  return code;
}
// SportAPI NBA IDs, keyed by the normalized abbreviations used by the app.
export const teamIds: Record<Code, number> = {
  ATL: 19,
  BKN: 7,
  BOS: 30,
  CHA: 14,
  CHI: 27,
  CLE: 26,
  DAL: 24,
  DEN: 11,
  DET: 21,
  GSW: 16,
  HOU: 18,
  IND: 28,
  LAC: 33,
  LAL: 5,
  MEM: 20,
  MIA: 9,
  MIL: 17,
  MIN: 12,
  NOP: 3,
  NYK: 1,
  OKC: 15,
  ORL: 10,
  PHI: 2,
  PHX: 6,
  POR: 31,
  SAS: 22,
  SAC: 32,
  TOR: 25,
  UTA: 29,
  WSH: 34,
};
function teamLogo(code: Code, providerId: unknown) {
  return providerId === teamIds[code]
    ? `https://sportapi.ai/api/basketball/teams/${teamIds[code]}/logo`
    : null;
}
function team(v: unknown, played: boolean): Team {
  const t = obj(v);
  const code = teamCode(t);
  const logo = teamLogo(code, t.id);
  return {
    code,
    logo: t.logo_url === logo ? logo : null,
    score: played ? num(t.score) : null,
    periods: played ? list(t.periods ?? []).map(num) : [],
  };
}
const states: Record<string, string> = {
  NS: "試合前",
  FT: "試合終了",
  AOT: "延長終了",
  POST: "延期",
  CANC: "中止",
  HT: "ハーフタイム",
  OT: "延長",
  H1: "前半",
  H2: "後半",
  Q1: "1Q",
  Q2: "2Q",
  Q3: "3Q",
  Q4: "4Q",
};
function payload(raw: unknown) {
  const r = obj(raw);
  if (r.success !== true) throw Error("upstream");
  return r;
}
export function games(
  raw: unknown,
  date: string,
): (Game & { finalUpdate: number | null })[] {
  const r = payload(raw);
  if (r.date !== date || r.tz !== "Asia/Tokyo") throw Error("date");
  return list(r.data)
    .map((value) => {
      const g = obj(value),
        state = str(g.status);
      const start = new Date(str(g.start));
      const time = japan(start);
      if (
        obj(g.league).slug !== "nba" ||
        !time.startsWith(date) ||
        !Object.hasOwn(states, state)
      )
        throw Error("game");
      const live = !["NS", "FT", "AOT", "CANC", "POST"].includes(state);
      const final = state === "FT" || state === "AOT";
      const played = live || final;
      const updated = Date.parse(str(g.updated_at));
      return {
        id: id(g.id),
        finalUpdate:
          final &&
          g.live !== true &&
          g.has_boxscore === true &&
          updated > start.getTime() &&
          updated <= Date.now()
            ? updated
            : null,
        time: time.slice(11),
        status: [states[state], live ? str(g.clock) : ""].join(" ").trim(),
        live,
        venue: str(g.venue),
        home: team(g.home, played),
        away: team(g.away, played),
        box: played && g.has_boxscore !== false,
      };
    })
    .sort((a, b) => a.time.localeCompare(b.time));
}
export function standings(raw: unknown): Table {
  const r = payload(raw);
  if (obj(r.league).slug !== "nba") throw Error("league");
  const result: Table = {
    season: str(r.season),
    updated: r.updated_at ? japan(new Date(str(r.updated_at))) : "",
    east: [],
    west: [],
  };
  const seen = new Set<Code>();
  for (const group of list(r.data).map(obj)) {
    const rows =
      group.group === "Eastern Conference"
        ? result.east
        : group.group === "Western Conference"
          ? result.west
          : null;
    if (!rows) throw Error("conference");
    for (const t of list(group.table).map(obj)) {
      const code = teamCode(t.team);
      if (seen.has(code)) throw Error("duplicate");
      seen.add(code);
      const row: Row = {
        code,
        logo: teamLogo(code, obj(t.team).id),
        rank: id(t.position),
        w: num(t.won),
        l: num(t.lost),
        pct: num(t.win_pct),
        gb: num(t.games_behind),
        last: str(t.last10),
        streak: str(t.streak),
      };
      rows.push(row);
    }
    rows.sort((a, b) => a.rank - b.rank);
  }
  return result;
}
export function roster(raw: unknown, team: number) {
  const r = payload(raw);
  if (obj(r.team).id !== team) throw Error("team");
  const members = new Map<number, RosterPlayer>();
  for (const p of list(r.data).map(obj)) {
    const name = str(p.name).trim();
    const memberId = optionalId(p.id);
    if (p.team_id === team && memberId && name)
      members.set(memberId, { id: memberId, name });
  }
  return { members: [...members.values()] };
}
function line(r: Obj) {
  return {
    min: num(r.minutes),
    pts: num(r.pts),
    ast: num(r.ast),
    reb: num(r.reb),
    oreb: num(r.oreb),
    dreb: num(r.dreb),
    blk: num(r.blk),
    stl: num(r.stl),
  };
}
function gameLine(r: Obj) {
  return {
    ...line(r),
    dnp: !!r.dnp,
    fgm: num(r.fgm),
    fga: num(r.fga),
    tpm: num(r.tpm),
    tpa: num(r.tpa),
    tov: num(r.tov),
  };
}

export function players(raw: unknown, game: number): Players {
  const r = payload(raw);
  const match = obj(r.game);
  if (
    match.id !== game ||
    (match.league !== undefined && obj(match.league).slug !== "nba")
  )
    throw Error("game");
  const data = obj(r.data);
  const side = (v: unknown): Player[] =>
    list(v)
      .map(obj)
      .map((p) => ({
        id: optionalId(obj(p.player).id),
        name: str(obj(p.player).name),
        position: str(obj(p.player).position).trim() || null,
        starter: typeof p.starter === "boolean" ? p.starter : null,
        ...gameLine(p),
      }));
  return { home: side(data.home), away: side(data.away) };
}

// A box score can be partial even when the game is marked final.
export function completeBox(
  raw: unknown,
  box: Players,
  updated: number,
  scores: Record<keyof Players, number | null>,
) {
  const game = obj(obj(raw).game);
  if (
    (game.status !== undefined &&
      game.status !== "FT" &&
      game.status !== "AOT") ||
    game.live === true ||
    game.has_boxscore === false ||
    (game.updated_at !== undefined &&
      Date.parse(str(game.updated_at)) !== updated)
  )
    return false;
  const { home, away } = scores;
  if (!home || !away || home === away) return false;
  const seen = new Set<number>();
  for (const side of sides) {
    let points = 0;
    let count = 0;
    for (const { id, dnp, name, position: _, starter: __, ...stats } of box[
      side
    ]) {
      if (!id || !name || seen.has(id)) return false;
      seen.add(id);
      if (dnp) continue;
      if (
        stats.pts === null ||
        Object.values(stats).some((n) => n === null || n < 0)
      )
        return false;
      points += stats.pts;
      count++;
    }
    if (count < 5 || points !== scores[side]) return false;
  }
  return true;
}

function knownTeam(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const team = obj(value);
  return codes.find((c) => teamIds[c] === team.id) ?? null;
}

// Use one season/team/stage throughout. Never average game ratios or mix totals with averages.
function seasonRatio(row: Obj) {
  const totals = row.totals as Obj | undefined;
  const useTotals = num(totals?.ast) !== null && num(totals?.tov) !== null;
  const ast = num(useTotals ? totals?.ast : row.ast);
  const tov = num(useTotals ? totals?.tov : row.tov);
  return ast !== null && ast >= 0 && tov !== null && tov > 0 ? ast / tov : null;
}

export function profile(raw: unknown, playerId: number): Profile {
  const p = obj(payload(raw).data);
  if (p.id !== playerId || !str(p.name).trim()) throw Error("player");
  const birth = str(p.birth_date);
  const today = japan().slice(0, 10);
  let age: number | null = null;
  if (
    /^\d{4}-\d{2}-\d{2}$/.test(birth) &&
    Number.isFinite(Date.parse(birth)) &&
    new Date(birth).toISOString().startsWith(birth)
  ) {
    const years =
      Number(today.slice(0, 4)) -
      Number(birth.slice(0, 4)) -
      Number(today.slice(5) < birth.slice(5));
    if (years > 0 && years < 120) age = years;
  }
  const rows = (v: unknown): Obj[] =>
    Array.isArray(v) ? v.filter((r) => r && typeof r === "object") : [];
  const valid = new Set<Profile["seasons"][number]>();
  const seasons = rows(p.seasons)
    .flatMap((r) => {
      const season = str(r.season);
      if (
        (r.league as Obj | undefined)?.slug !== "nba" ||
        !/^\d{4}-\d{2}$/.test(season)
      )
        return [];
      const row = {
        ...line(r),
        season,
        stage: str(r.stage),
        team: knownTeam(r.team),
        games: num(r.games),
        astTo: seasonRatio(r),
        fg: num(r.fg_pct),
        three: num(r.tp_pct),
        ft: num(r.ft_pct),
      };
      if (row.stage === "playoffs" && hasConsistentTotals(r)) valid.add(row);
      return [row];
    })
    .sort((a, b) => b.season.localeCompare(a.season));
  markPlayIns(seasons, valid);
  const recent = rows(p.last_games)
    .flatMap((r) => {
      const start = str(r.start);
      if (
        r.league_id !== 1 ||
        !/T.*(?:Z|[+-]\d\d:\d\d)$/.test(start) ||
        !Number.isFinite(Date.parse(start))
      )
        return [];
      const day = japan(new Date(start)).slice(0, 10);
      return [
        {
          ...gameLine(r),
          ftm: num(r.ftm),
          fta: num(r.fta),
          day,
          opponent: knownTeam(r.opponent),
          result: r.result === "W" || r.result === "L" ? r.result : "",
        },
      ];
    })
    .sort((a, b) => b.day.localeCompare(a.day));
  return {
    id: playerId,
    name: str(p.name).trim(),
    team: knownTeam(p.team),
    jersey: typeof p.jersey === "number" ? String(p.jersey) : str(p.jersey),
    position: str(p.position),
    age,
    birthDate: age === null ? null : birth,
    birthPlace: str(p.birth_place).trim(),
    country: str(p.country).trim(),
    height: num(p.height_cm),
    weight: num(p.weight_kg),
    seasons,
    recent,
  };
}

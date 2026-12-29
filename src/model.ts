export const teams = {
  ATL: "ホークス",
  BOS: "セルティックス",
  BKN: "ネッツ",
  CHA: "ホーネッツ",
  CHI: "ブルズ",
  CLE: "キャバリアーズ",
  DET: "ピストンズ",
  IND: "ペイサーズ",
  MIA: "ヒート",
  MIL: "バックス",
  NYK: "ニックス",
  ORL: "マジック",
  PHI: "76ers",
  TOR: "ラプターズ",
  WSH: "ウィザーズ",
  DAL: "マーベリックス",
  DEN: "ナゲッツ",
  GSW: "ウォリアーズ",
  HOU: "ロケッツ",
  LAC: "クリッパーズ",
  LAL: "レイカーズ",
  MEM: "グリズリーズ",
  MIN: "ティンバーウルブズ",
  NOP: "ペリカンズ",
  OKC: "サンダー",
  PHX: "サンズ",
  POR: "トレイルブレイザーズ",
  SAC: "キングス",
  SAS: "スパーズ",
  UTA: "ジャズ",
};
export type Code = keyof typeof teams;
export const codes = Object.keys(teams) as Code[];
export const sides = ["home", "away"] as const;
export type Side = (typeof sides)[number];
export type Team = {
  logo: string | null;
  code: Code;
  score: number | null;
  periods: (number | null)[];
};
export type Game = Record<Side, Team> & {
  id: number;
  time: string;
  status: string;
  live: boolean;
  venue: string;
  box: boolean;
};
export type Row = {
  logo: string | null;
  code: Code;
  rank: number;
  w: number | null;
  l: number | null;
  pct: number | null;
  gb: number | null;
  last: string;
  streak: string;
};
export type Table = {
  season: string;
  updated: string;
  east: Row[];
  west: Row[];
};
export type RosterPlayer = { id: number; name: string };
type Line = {
  min: number | null;
  pts: number | null;
  ast: number | null;
  reb: number | null;
  oreb: number | null;
  dreb: number | null;
  blk: number | null;
  stl: number | null;
};
export type GameLine = Line & {
  dnp: boolean;
  fgm: number | null;
  fga: number | null;
  tpm: number | null;
  tpa: number | null;
  tov: number | null;
};
export type Player = GameLine & {
  id: number | null;
  name: string;
  position: string | null;
  starter: boolean | null;
};
export type Players = Record<Side, Player[]>;
export function japan(date = new Date()) {
  return new Date(date.getTime() + 9 * 3600_000).toISOString().slice(0, 16);
}
export function shift(day: string, n: number) {
  const d = new Date(day);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function dateRange(today = japan().slice(0, 10)) {
  return { min: shift(today, -365), max: shift(today, 180) };
}

export function validDay(day: string) {
  const { min, max } = dateRange();
  return (
    day >= min &&
    day <= max &&
    Number.isFinite(Date.parse(day)) &&
    shift(day, 0) === day
  );
}

export const normalizedName = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

export type Profile = {
  id: number;
  name: string;
  team: Code | null;
  jersey: string;
  position: string;
  age: number | null;
  birthDate: string | null;
  birthPlace: string;
  country: string;
  height: number | null;
  weight: number | null;
  seasons: (Line & {
    season: string;
    stage: string;
    playIn?: boolean;
    splitRef?: string;
    team: Code | null;
    games: number | null;
    astTo: number | null;
    fg: number | null;
    three: number | null;
    ft: number | null;
  })[];
  recent: (GameLine & {
    ftm: number | null;
    fta: number | null;
    day: string;
    opponent: Code | null;
    result: string;
  })[];
};

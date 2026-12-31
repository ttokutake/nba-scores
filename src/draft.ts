// データ索引はコードと分けて管理する。data/README.md を参照。
import careerTitles from "../data/career/qualified.json" with { type: "json" };
import data from "../data/draft.json" with { type: "json" };
import { normalizedName } from "./model.ts";

const picks: Record<string, (number | string)[]> = data.picks;
const revisions: Record<string, number> = data.revisions;

// 検証済み索引にある公開記事名だけを使い、生年月日では検索しない。
export function qualifiedArticle(name: string, birthDate?: string | null) {
  if (!birthDate) return;
  const title = normalizedName(
    `${name} (basketball, born ${birthDate.slice(0, 4)})`,
  );
  const matches = Object.entries({ ...data.qualified, ...careerTitles }).filter(
    ([, article]) => normalizedName(article) === title,
  );
  if (matches.length === 1) return { id: matches[0][0], title: matches[0][1] };
}

export function draftPick(id: string) {
  if (!/^Q[1-9]\d*$/.test(id) || !picks[id]) return;
  const [year, round, pick, team] = picks[id];
  return { year, round, pick, team, revision: revisions[year] };
}

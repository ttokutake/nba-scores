import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const repo = "ttokutake/nba-scores";
const main = "refs/heads/main";

type GitHubResult = Record<string, unknown>;

function api(path: string): GitHubResult {
  try {
    const json = execFileSync("gh", ["api", `repos/${repo}/${path}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return JSON.parse(json);
  } catch {
    // 応答や標準エラーに認証情報が含まれる可能性がある。
    throw Error("GitHub の配信条件を確認できません");
  }
}

function completeList(
  response: GitHubResult,
  key: "workflow_runs" | "jobs",
): GitHubResult[] {
  const rows = response[key];
  if (!Array.isArray(rows) || response.total_count !== rows.length)
    throw Error("GitHub の検査結果が不完全です");
  return rows;
}

function codeqlReady(sha: string, get: typeof api) {
  const runs = completeList(
    get(`actions/runs?branch=main&event=dynamic&head_sha=${sha}&per_page=100`),
    "workflow_runs",
  ).filter(
    (run) =>
      run.path === "dynamic/github-code-scanning/codeql" &&
      run.name === "Push on main",
  );
  if (!runs.length) return false;
  const [run] = runs;
  if (
    runs.length !== 1 ||
    typeof run.id !== "number" ||
    !Number.isSafeInteger(run.id) ||
    run.id <= 0 ||
    run.head_sha !== sha ||
    run.head_branch !== "main" ||
    run.event !== "dynamic" ||
    run.run_attempt !== 1
  )
    throw Error("対象コミットの CodeQL 実行を一意に特定できません");
  if (run.conclusion === null && run.status !== "completed") return false;
  if (run.status !== "completed" || run.conclusion !== "success")
    throw Error("CodeQL が成功していません");

  const jobs = completeList(
    get(`actions/runs/${run.id}/attempts/1/jobs?per_page=100`),
    "jobs",
  );
  for (const name of ["Analyze (actions)", "Analyze (javascript-typescript)"]) {
    const matches = jobs.filter((job) => job.name === name);
    const [job] = matches;
    if (
      matches.length !== 1 ||
      job.run_id !== run.id ||
      job.head_sha !== sha ||
      job.status !== "completed" ||
      job.conclusion !== "success"
    )
      throw Error(`CodeQL の ${name} を確認できません`);
  }
  return true;
}

export async function checkPublish(
  step: string,
  env: NodeJS.ProcessEnv,
  get = api,
  wait: (ms: number) => Promise<void> = sleep,
) {
  const sha = env.GITHUB_SHA ?? "";
  if (
    env.GITHUB_REPOSITORY !== repo ||
    env.GITHUB_REPOSITORY_ID !== "1511360764" ||
    env.GITHUB_EVENT_NAME !== "push" ||
    env.GITHUB_REF !== main ||
    env.GITHUB_REF_PROTECTED !== "true" ||
    env.GITHUB_RUN_ATTEMPT !== "1" ||
    env.GITHUB_WORKFLOW_REF !== `${repo}/.github/workflows/ci.yml@${main}` ||
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha) ||
    env.GITHUB_WORKFLOW_SHA !== sha
  )
    throw Error("保護された main の初回配信だけを許可します");
  if (step === "codeql") {
    for (let attempt = 1; attempt <= 60; attempt++) {
      if (codeqlReady(sha, get)) return;
      if (attempt < 60) await wait(10000);
    }
    throw Error("CodeQL の確認が時間切れです");
  }
  if (step !== "current") throw Error("不明な配信検査です");
  // Cloudflare Workers and Pages の GitHub App による二重配信を防ぐ。
  if (
    get(`commits/${sha}/check-runs?app_id=85455&filter=all`).total_count !== 0
  )
    throw Error("Workers Builds の重複を排除できません");
  if (get("commits/main").sha !== sha) throw Error("main が更新されました");
}

if (import.meta.main) await checkPublish(process.argv[2], process.env);

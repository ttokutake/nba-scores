import { expect, test, vi } from "vitest";
import { checkPublish } from "./check-main.ts";

const sha = "a".repeat(64);
const env = {
  GITHUB_REPOSITORY: "ttokutake/nba-scores",
  GITHUB_REPOSITORY_ID: "1511360764",
  GITHUB_EVENT_NAME: "push",
  GITHUB_REF: "refs/heads/main",
  GITHUB_REF_PROTECTED: "true",
  GITHUB_RUN_ATTEMPT: "1",
  GITHUB_WORKFLOW_REF:
    "ttokutake/nba-scores/.github/workflows/ci.yml@refs/heads/main",
  GITHUB_WORKFLOW_SHA: sha,
  GITHUB_SHA: sha,
};
const run = {
  id: 7,
  path: "dynamic/github-code-scanning/codeql",
  name: "Push on main",
  head_sha: sha,
  head_branch: "main",
  event: "dynamic",
  run_attempt: 1,
  status: "completed",
  conclusion: "success",
};
const jobs = ["Analyze (actions)", "Analyze (javascript-typescript)"].map(
  (name) => ({
    name,
    run_id: 7,
    head_sha: sha,
    status: "completed",
    conclusion: "success",
  }),
);
const runs = (...rows: Record<string, unknown>[]) => ({
  total_count: rows.length,
  workflow_runs: rows,
});

test("両方の Git 形式で同じ main の CodeQL 完了と配信直前の状態を照合する", async () => {
  for (const id of [sha.slice(0, 40), sha]) {
    const context = { ...env, GITHUB_SHA: id, GITHUB_WORKFLOW_SHA: id };
    const get = vi
      .fn()
      .mockReturnValueOnce(runs())
      .mockReturnValueOnce(
        runs({ ...run, head_sha: id, status: "in_progress", conclusion: null }),
      )
      .mockReturnValueOnce(runs({ ...run, head_sha: id }))
      .mockReturnValueOnce({
        total_count: 2,
        jobs: jobs.map((j) => ({ ...j, head_sha: id })),
      })
      .mockReturnValueOnce({ total_count: 0 })
      .mockReturnValueOnce({ sha: id });
    const wait = vi.fn();
    await checkPublish("codeql", context, get, wait);
    await checkPublish("current", context, get);
    expect(wait.mock.calls).toEqual([[10000], [10000]]);
    expect(get.mock.calls.slice(2).flat()).toEqual([
      `actions/runs?branch=main&event=dynamic&head_sha=${id}&per_page=100`,
      "actions/runs/7/attempts/1/jobs?per_page=100",
      `commits/${id}/check-runs?app_id=85455&filter=all`,
      "commits/main",
    ]);
  }
});

test("配信元や初回実行の条件が一つでも違えば照会前に停止する", async () => {
  const get = vi.fn();
  for (const key of Object.keys(env))
    await expect(
      checkPublish("current", { ...env, [key]: "other" }, get),
    ).rejects.toThrow(/初回/);
  await expect(
    checkPublish(
      "current",
      {
        ...env,
        GITHUB_SHA: "a".repeat(41),
        GITHUB_WORKFLOW_SHA: "a".repeat(41),
      },
      get,
    ),
  ).rejects.toThrow(/初回/);
  expect(get).not.toHaveBeenCalled();
  for (const response of [{ total_count: 1 }, {}, { total_count: 0 }])
    await expect(
      checkPublish("current", env, () => response),
    ).rejects.toThrow();
});

test("CodeQL の重複、取り違え、再実行、失敗、ジョブの欠落や待ち時間超過を拒否する", async () => {
  for (const result of [
    runs(run, run),
    { ...runs(run), total_count: 2 },
    ...[
      { head_sha: "other" },
      { event: "push" },
      { head_branch: "other" },
      { run_attempt: 2 },
      { conclusion: "failure" },
    ].map((patch) => runs({ ...run, ...patch })),
  ])
    await expect(checkPublish("codeql", env, () => result)).rejects.toThrow();
  for (const list of [
    jobs.slice(1),
    [...jobs, jobs[1]],
    ...[{ run_id: 8 }, { head_sha: "other" }, { conclusion: "skipped" }].map(
      (patch) => [jobs[0], { ...jobs[1], ...patch }],
    ),
  ]) {
    const get = vi
      .fn()
      .mockReturnValueOnce(runs(run))
      .mockReturnValueOnce({ total_count: list.length, jobs: list });
    await expect(checkPublish("codeql", env, get)).rejects.toThrow(/Analyze/);
  }
  const missing = vi.fn(() => runs());
  const wait = vi.fn();
  await expect(checkPublish("codeql", env, missing, wait)).rejects.toThrow(
    /時間切れ/,
  );
  expect(missing).toHaveBeenCalledTimes(60);
  expect(wait).toHaveBeenCalledTimes(59);
});

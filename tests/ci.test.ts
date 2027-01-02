import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type TestContext, test } from "vitest";
import { checkRelease, checkTested } from "../scripts/worker-manifest.ts";

const sha = "a".repeat(64);

function scratch({ onTestFinished }: TestContext) {
  const path = mkdtempSync(join(tmpdir(), "nba-ci-"));
  onTestFinished(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

test("workerd と配信入力のハッシュ、ファイル一覧、公開条件を検証する", (context) => {
  const bundle = scratch(context);
  const dir = join(bundle, "release");
  mkdirSync(dir);
  const output = join(bundle, "output");
  const config = {
    ...JSON.parse(readFileSync("wrangler.jsonc", "utf8")),
    main: "index.js",
  };
  const hash = (s: string) => createHash("sha256").update(s).digest("hex");
  const index = join(dir, "index.js");
  writeFileSync(index, "test");
  const setup = (changes = {}) => {
    const body = JSON.stringify({ ...config, ...changes });
    writeFileSync(join(dir, "wrangler.jsonc"), body);
    const manifest = `${hash("test")}  index.js\n${hash(body)}  wrangler.jsonc\n`;
    writeFileSync(join(bundle, "manifest"), manifest);
    return hash(manifest);
  };
  const digest = setup();
  const tested = join(bundle, "tested.sha256");
  writeFileSync(tested, sha);
  expect(() => checkTested(bundle, output)).toThrow();
  writeFileSync(tested, `${hash("test")} \n`);
  expect(() => checkTested(bundle, output)).toThrow();
  writeFileSync(tested, `${hash("test")}\n`);
  checkTested(bundle, output);
  expect(readFileSync(output, "utf8")).toBe(`manifest=${digest}\n`);
  checkRelease(dir, digest);
  expect(() => checkRelease(dir, sha)).toThrow();
  for (const changes of [
    { name: "other" },
    { main: "other" },
    { preview_urls: true },
    { workers_dev: false },
    { routes: ["x"] },
    { route: "x" },
    { secrets: { required: [] } },
    { observability: { enabled: true } },
    { assets: {} },
  ]) {
    const bad = setup(changes);
    expect(() => checkRelease(dir, bad)).toThrow(/設定/);
  }
  setup();
  writeFileSync(index, "changed");
  expect(() => checkTested(bundle, output)).toThrow();
  expect(() => checkRelease(dir, digest)).toThrow();
  unlinkSync(index);
  writeFileSync(join(bundle, "link"), "test");
  symlinkSync(join(bundle, "link"), index);
  expect(() => checkRelease(dir, digest)).toThrow(/通常ファイル/);
  writeFileSync(join(dir, "extra"), "");
  expect(() => checkRelease(dir, digest)).toThrow(/一覧/);
});

test("差分不明なら網羅検査を選び、不正なキャッシュは展開しない", (context) => {
  const dir = scratch(context);
  const output = join(dir, "output");
  const runModel = (step: "changed" | "verify") =>
    execFileSync(process.execPath, ["scripts/check-quota-model.ts", step], {
      env: {
        PATH: process.env.PATH,
        BEFORE: "unknown",
        GITHUB_OUTPUT: output,
        RUNNER_TEMP: dir,
        QUINT_HOME: dir,
        JAVA_HOME_21_X64: dir,
        APALACHE: "1.0.0",
        APALACHE_SHA256: sha,
      },
      stdio: "pipe",
    });
  runModel("changed");
  expect(readFileSync(output, "utf8")).toBe("required=true\n");
  const archive = join(dir, "apalache.tgz");
  writeFileSync(archive, "corrupt");
  expect(() => runModel("verify")).toThrow(/SHA-256/);
  unlinkSync(archive);
  symlinkSync(output, archive);
  expect(() => runModel("verify")).toThrow(/通常ファイル/);
});

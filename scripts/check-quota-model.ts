import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  appendFileSync,
  constants,
  createReadStream,
  lstatSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";

const inputs = [
  "tests/spec",
  "tests/quota-model.test.ts",
  "tests/quota.test.ts",
  "tests/api.test.ts",
  "server/quota.ts",
  "server/api.ts",
  "server/worker.ts",
  "src/model.ts",
  "wrangler.jsonc",
  ".github/workflows/ci.yml",
  "scripts/check-quota-model.ts",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  ".node-version",
];

function required(before = "") {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(before)) return true;
  try {
    execFileSync("git", ["cat-file", "-e", `${before}^{commit}`], {
      stdio: "ignore",
    });
    execFileSync("git", ["diff", "--quiet", before, "HEAD", "--", ...inputs]);
    return false;
  } catch {
    // 浅いチェックアウトなどで差分を確定できなければ網羅検査する。
    return true;
  }
}

async function verify() {
  const {
    APALACHE: version = "",
    APALACHE_SHA256: expected = "",
    JAVA_HOME_21_X64: java,
    RUNNER_TEMP: temp,
    QUINT_HOME: home,
  } = process.env;
  if (
    !/^\d+\.\d+\.\d+$/.test(version) ||
    !/^[0-9a-f]{64}$/.test(expected) ||
    !java ||
    !temp ||
    !home
  )
    throw Error("TLC の検査設定が不正です");
  const archive = join(temp, "apalache.tgz");
  const dist = join(home, `apalache-dist-${version}`);
  mkdirSync(dist, { recursive: true });
  const cached = lstatSync(archive, { throwIfNoEntry: false });
  if (cached) {
    if (!cached.isFile()) throw Error("キャッシュが通常ファイルではありません");
    console.log("Apalache のキャッシュを使用します");
  } else {
    execFileSync(
      "curl",
      [
        "-fsSL",
        "--proto",
        "=https",
        "--retry",
        "2",
        "--max-time",
        "60",
        `https://github.com/apalache-mc/apalache/releases/download/v${version}/apalache.tgz`,
        "-o",
        archive,
        "--write-out",
        "取得量: %{size_download} bytes\\n",
      ],
      { stdio: "inherit" },
    );
  }
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  if (hash.digest("hex") !== expected)
    throw Error("Apalache の SHA-256 が一致しません");
  execFileSync("tar", ["-xzf", archive, "-C", dist], { stdio: "inherit" });
  accessSync(join(dist, "apalache/bin/apalache-mc"), constants.X_OK);
  execFileSync(
    "pnpm",
    [
      "exec",
      "quint",
      "verify",
      "tests/spec/quota.qnt",
      "--backend",
      "tlc",
      "--apalache-version",
      version,
      "--invariants",
      "limits",
      "conservation",
      "cooldown",
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        JAVA_HOME: java,
        PATH: `${java}/bin:${process.env.PATH}`,
      },
    },
  );
}

const step = process.argv[2];
if (step === "changed") {
  if (required(process.env.BEFORE)) {
    const output = process.env.GITHUB_OUTPUT;
    if (!output) throw Error("GITHUB_OUTPUT が未設定です");
    appendFileSync(output, "required=true\n");
  } else console.log("利用枠モデルと関連ファイルに変更はありません");
} else if (step === "verify") await verify();
else throw Error("不明な利用枠検査です");

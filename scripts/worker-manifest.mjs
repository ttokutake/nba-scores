import { createHash } from "node:crypto";
import { appendFileSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const files = ["index.js", "wrangler.jsonc"];
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function workerManifest(dir) {
  return files
    .map((file) => {
      const path = join(dir, file);
      if (!lstatSync(path).isFile())
        throw Error("配信物は通常ファイルに限ります");
      return `${hash(readFileSync(path))}  ${file}\n`;
    })
    .join("");
}

export function checkTested(bundle, output) {
  const manifest = workerManifest(join(bundle, "release"));
  if (
    manifest !== readFileSync(join(bundle, "manifest"), "utf8") ||
    `${manifest.slice(0, 64)}\n` !==
      readFileSync(join(bundle, "tested.sha256"), "utf8")
  )
    throw Error("workerd が検証した成果物と一致しません");
  appendFileSync(output, `manifest=${hash(manifest)}\n`);
}

export function checkRelease(dir, expected) {
  if (!isDeepStrictEqual(readdirSync(dir).sort(), files))
    throw Error("配信ファイルの一覧が一致しません");
  const manifest = workerManifest(dir);
  if (hash(manifest) !== expected)
    throw Error("検証済みのハッシュと一致しません");
  let config;
  try {
    config = JSON.parse(readFileSync(join(dir, "wrangler.jsonc"), "utf8"));
  } catch {
    throw Error("公開 Worker の設定を読み取れません");
  }
  if (
    config.name !== "nba-scores" ||
    config.main !== "index.js" ||
    config.workers_dev !== true ||
    config.preview_urls !== false ||
    !Array.isArray(config.routes) ||
    config.routes.length ||
    "route" in config ||
    !isDeepStrictEqual(config.secrets?.required, ["SPORTAPI_KEY"]) ||
    config.observability?.enabled !== false ||
    "assets" in config
  )
    throw Error("公開 Worker の設定が一致しません");
  process.stdout.write(manifest);
}

if (import.meta.main) {
  const step = process.argv[2];
  if (step === "tested") checkTested("bundle", process.env.GITHUB_OUTPUT);
  else if (step === "release")
    checkRelease(
      join(process.env.RUNNER_TEMP, "release"),
      process.env.EXPECTED,
    );
  else throw Error("不明な成果物検査です");
}

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { workerManifest } from "./worker-manifest.ts";

const run = (args: string[]) =>
  execFileSync(
    "wrangler",
    ["deploy", ...args, "--dry-run", "--config", "wrangler.jsonc"],
    { stdio: "inherit" },
  );
mkdirSync("bundle/release", { recursive: true });
run(["--outdir", "bundle/release"]);
const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
config.main = "index.js";
process.chdir("bundle/release");
writeFileSync("wrangler.jsonc", `${JSON.stringify(config, null, 2)}\n`);
run(["index.js", "--no-bundle", "--outdir", "../verify"]);
if (!readFileSync("index.js").equals(readFileSync("../verify/index.js")))
  throw Error("Worker changed during dry-run");
writeFileSync("../manifest", workerManifest("."));

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const run = (args) =>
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
const hash = (path) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
if (hash("index.js") !== hash("../verify/index.js"))
  throw Error("Worker changed during dry-run");
writeFileSync(
  "../manifest",
  ["index.js", "wrangler.jsonc"]
    .map((path) => `${hash(path)}  ${path}\n`)
    .join(""),
);

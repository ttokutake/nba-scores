import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname } from "node:path";

// The static asset router would bypass the Access check in the entry.
const types = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
};
const files = {};
for (const path of [
  "index.html",
  ...readdirSync("dist/assets").map((n) => `assets/${n}`),
]) {
  const mime = types[extname(path)];
  if (!mime) throw Error(`Unexpected asset ${path}`);
  files[`/${path}`] = [mime, readFileSync(`dist/${path}`, "utf8")];
}
mkdirSync(".worker", { recursive: true });
writeFileSync(
  ".worker/index.mjs",
  `
import worker from "../server/worker.ts";
export {Scores} from "../server/worker.ts";
const files=${JSON.stringify(files)};
export default {fetch(req,env,ctx){return worker.fetch(req,env,ctx,files)}};
`,
);

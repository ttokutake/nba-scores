import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname } from "node:path";

// Keep the origin check and the embedded assets in the same tested entry.
const types = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
};
// Only Vite outputs with the default [name]-[hash] pattern are immutable.
// A file copied into dist/assets can look versioned without being in the build.
const manifest = JSON.parse(readFileSync("dist/.vite/manifest.json", "utf8"));
const versioned = new Set(
  Object.values(manifest)
    .flatMap(({ file, css }) => [file, ...(css ?? [])])
    .filter((path) =>
      /^assets\/(?:index-[\w-]{8}\.(?:js|css)|career-\d-[\w-]{8}\.js)$/.test(
        path,
      ),
    ),
);
const files = {};
for (const path of [
  "index.html",
  ...readdirSync("dist/assets").map((n) => `assets/${n}`),
]) {
  const mime = types[extname(path)];
  if (!mime) throw Error(`Unexpected asset ${path}`);
  files[`/${path}`] = [
    mime,
    readFileSync(`dist/${path}`, "utf8"),
    versioned.has(path),
  ];
}
mkdirSync(".worker", { recursive: true });
writeFileSync(
  ".worker/index.mjs",
  `
import worker from "../server/worker.ts";
export {Scores} from "../server/worker.ts";
const files=${JSON.stringify(files)};
export default {fetch(req,env){return worker.fetch(req,env,files)}};
`,
);

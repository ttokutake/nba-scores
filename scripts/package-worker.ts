import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname } from "node:path";
import type { Manifest } from "vite";

// オリジン検証と埋め込み資材を同じエントリーポイントにまとめてテストする。
const types: Record<string, string> = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
};
// 不変として扱うのは、既定の [name]-[hash] 形式で Vite が出力したファイルだけ。
// dist/assets にコピーしただけのファイルも、名前だけではビルド成果物と区別できない。
const manifest: Manifest = JSON.parse(
  readFileSync("dist/.vite/manifest.json", "utf8"),
);
const versioned = new Set(
  Object.values(manifest)
    .flatMap(({ file, css }) => [file, ...(css ?? [])])
    .filter((path) =>
      /^assets\/(?:index-[\w-]{8}\.(?:js|css)|career-\d-[\w-]{8}\.js)$/.test(
        path,
      ),
    ),
);
const files: Record<string, [mime: string, body: string, immutable: boolean]> =
  {};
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

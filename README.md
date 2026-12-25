# NBAスコア

日本時間の試合予定・結果、クォーター別得点、選手成績、東西の順位表をスマホで確認する個人用アプリです。ホームチームは左側です。日付は矢印、曜日の列、日付を押して開くカレンダーで選べます。未接続時は日付選択と東西の所属チームだけを利用できます。

## 開発

Node.js 26 と pnpm 11.25.0 を使います。アプリを開く前に、次のコマンドを実行します。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

開発用 URL は http://127.0.0.1:3000 です。ポートは固定です。

### SportAPI を接続する場合

[利用規約](https://sportapi.ai/terms) と [API 仕様](https://sportapi.ai/docs) を確認し、開発サーバーの環境変数 `SPORTAPI_KEY` にキーを設定します。送信先は `https://sportapi.ai` に固定し、サーバー側でのみ `X-Api-Key` ヘッダーに付与します。キーはブラウザや Git に渡さず、開発サーバーは本人だけが利用できる環境で起動してください。

ローカルでは Git の除外対象である `.dev.vars` にエディタで変数を設定し、次のコマンドで起動できます。

```sh
node --env-file=.dev.vars node_modules/vite/bin/vite.js --port 3000 --strictPort
```

## 検証

```sh
pnpm check
pnpm test
pnpm build
WRANGLER_SEND_METRICS=false pnpm dry-run
CHROMIUM_PATH=/usr/bin/chromium pnpm test:e2e
(cd bundle/release && sha256sum -c ../manifest && test "$(cat ../tested.sha256)" = "$(sha256sum index.js | cut -d' ' -f1)")
```

- check は Biome、Knip のファイル検査、TypeScript、test は Vitest です。CI は Playwright の Chromium を用意するため CHROMIUM_PATH を省略します。
- Vite 出力の HTML・JS・CSS を単一の Worker にまとめ、全経路で [Cloudflare Access の ctx.access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) を確認します。Wrangler 4.176.0 の dry-run で一度束ね、配信時と同じ --no-bundle で内容が変わらないことを確かめます。
- Playwright は Wrangler 付属の Miniflare と workerd で bundle/release/index.js を実行します。未認証経路は生成物をそのまま使用し、認証済み経路のみテスト内で Access コンテキストを与えます。上流は合成応答です。HTML・JS・CSS を dist と照合し、320・390・768px で操作します。
- 開発時の Vite ミドルウェアも同じ API 処理を使います。日程のキャッシュ上限は当日60秒、前日5分、その他15分、順位は30分、選手は2分です。上流のキャッシュ禁止・短い有効期限を優先します。自動ポーリングはありません。
- 本番用の Durable Object は同じ取得を集約し、データはメモリだけに保持します。回数と待機期限を永続化し、UTC で日950回、月6,800回までに制限します。失敗も数え、429 では Retry-After に従います。開発時の回数は再起動でリセットされ、他の環境と合算されません。

## 本番化前に必要な作業

直接配信は無効です。現状は workers.dev、プレビュー URL、追加ルートをすべて無効にしています。

1. main を保護し、verify、CodeQL、Dependency Review、Renovate の権限と稼働を確認します。Cloudflare Workers Builds の自動配信は使いません。
2. 本人だけに許可する Access と配信ホストを決めます。Worker のルートと CI の設定検査を合わせ、本人以外や迂回経路を許可しないことを確認する access-audit.yml を追加します。監査は信頼済み main のコードと読み取り専用権限を使い、PR、日次、配信前に実行します。
3. Cloudflare 側に Durable Object と Worker Secret の SPORTAPI_KEY を用意します。GitHub の cloudflare-production 環境に CLOUDFLARE_ACCOUNT_ID と対象用の最小権限の CLOUDFLARE_DEPLOY_TOKEN を設定します。初回の本番操作には別途承認が必要です。
4. 準備完了後にのみ CI の publish ジョブの固定無効条件を外し、リポジトリ変数 NBA_DEPLOY_ENABLED を true にします。保護された main の初回実行、同じ SHA の CodeQL・Access 監査成功、最新コミット、配信物の SHA-256 一致を要求します。本番で未認証時の拒否と本人ログイン後の操作を検証します。

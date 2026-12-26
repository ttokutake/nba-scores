# NBAスコア

日本時間の試合予定・結果、クォーター別得点、選手成績、東西の順位表をスマホで確認するWeb アプリです。ホームチームは左側です。日付は矢印、曜日の列、日付を押して開くカレンダーで選べます。未接続時は日付選択と東西の所属チームだけを利用できます。

## 開発

Node.js 26 と pnpm 11.25.0 を使います。アプリを開く前に、次のコマンドを実行します。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

開発用 URL は http://127.0.0.1:3000 です。ポートは固定です。

### SportAPI を接続する場合

[利用規約](https://sportapi.ai/terms) と [API 仕様](https://sportapi.ai/docs) を確認し、開発サーバーの環境変数 `SPORTAPI_KEY` にキーを設定します。送信先は `https://sportapi.ai` に固定し、サーバー側でのみ `X-Api-Key` ヘッダーに付与します。キーはブラウザや Git に渡さず、開発サーバーは本人だけが利用できる環境で起動してください。

Cloud の開発版で `503 unconfigured` が出たときは、起動した Vite に HTTP シークレットが渡ったかを確認します。キーの再発行は不要です。Vault の `SPORTAPI_KEY` は `sportapi.ai` だけに許可し、値を表示せず関連付けと有無だけを確認します。再起動時は対象の Vite だけを、シークレットが有効なセッションから既存のプレビューホスト指定と `pnpm dev` で起動します。プロキシとシステム証明書の設定を維持してください。Cloud の HTTP シークレットは本番に引き継がれません。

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
- Wrangler 4.176.0 で HTML・JS・CSS を埋め込んだ Worker を生成し、配信用の `--no-bundle` でも内容が一致することを確認します。
- Playwright は配信ファイルをそのまま Miniflare の workerd で動かし、320・390・768px で試験します。上流は合成応答だけを使い、別ホストの拒否、キー未設定、日付操作、再起動後の試合詳細、順位表、上流エラーを確認します。

## データと無料枠

[SportAPI の利用規約](https://sportapi.ai/terms) に従い、画面に必要な項目だけを返します。日程は日本時間の今日から過去365日〜先180日です。選手成績は取得済みの NBA 日程で対象になった試合だけを照会します。Worker の再起動で照合情報が消えた場合、画面から日程を一度だけ読み直します。

- [Free](https://sportapi.ai/pricing) はキーごとに UTC で1日1,000回、月7,000回。毎日と毎月1日の日本時間9時にそれぞれリセットされます。
- 全利用者で1つの SQLite Durable Object を共有します。上流呼び出し前に失敗分も含めて計上し、日950回、月6,800回を上限にします。日50回、月200回の余裕は同じキーを使う開発や他のクライアントも消費します。開発版の計数は別で、再起動すると消えます。
- UTC 日初の月残枠を当日を含む残日数で割り、小数点以下を切り捨てて日上限をさらに絞ります。31日月の初日は219回です。当日以外の日程と全選手成績はその内数で合計80回まで。当日分と順位表に枠を残します。
- 自動更新はありません。同じリクエストをまとめ、当日の日程と選手成績は最長15分、他の日程は30分、順位表は1時間メモリに保持します。上流の保存禁止や短い期限を優先します。取得時刻は上流の更新時刻とは異なります。
- 上流の429では全経路で待機し、502に変換した失敗は同一経路で30秒間抑制します。永続化するのは回数と待機期限のみです。再起動、キャッシュ禁止、集中アクセスで共有枠を使い切る場合があります。利用者別の保証はありません。
- [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) のリクエストは1日10万件、CPU は1件10msです。[Durable Objects Free](https://developers.cloudflare.com/durable-objects/platform/pricing/) にも別途1日10万件などの制限があります。静的ファイルも Worker を通り、上流に送らない要求も Cloudflare の枠を使います。

## 一般公開の準備

配信先は `https://nba-scores.tadatoshi-tokutake.workers.dev/` だけです。Access は不要です。プレビューと追加ルートは無効です。**CI の publish は固定で無効**です。Wrangler の設定自体は公開用なので、手元から deploy しないでください。

1. push 前に Cloudflare の対象 Worker の Settings → Build を確認します。GitHub Actions から直接配信するため、Workers Builds の Git 接続や本番・プレビューの自動配信を併用しません。GitHub App の連携だけでは自動配信の有無は分かりません。
2. GitHub で main に PR、最新化必須の `verify`、CodeQL のマージ保護を設定し、削除と強制 push を禁止します。CodeQL はエラーとセキュリティ High 以上をブロックします。PR で Dependency Review を確認します。
3. 本番操作の承認後に対象 Worker `nba-scores` の存在を確認します。未作成なら管理者が Git 未接続・公開ルートなしで先に用意します。Settings → Variables and Secrets に `SPORTAPI_KEY` を Secret として本人が登録します。名前だけを Wrangler の必須設定に含めています。`Scores` は初回配信の SQLite マイグレーションで作成します。
4. GitHub の Environment `cloudflare-production` は main 限定にし、変数 `CLOUDFLARE_ACCOUNT_ID` と Secret `CLOUDFLARE_DEPLOY_TOKEN` を設定します。[アカウント所有トークン](https://developers.cloudflare.com/workers/authorization/) は Individual Workers の `nba-scores` だけに Editor を付与します。GitHub に SportAPI のキーは渡しません。
5. 設定確認と配信承認後にリポジトリ変数 `NBA_DEPLOY_ENABLED` を `true` にし、固定無効条件を外す PR をマージします。保護された main の最新 SHA の初回 push 実行で、verify と同じ SHA の CodeQL 成功、Workers Builds との競合なし、検証済みファイルの SHA-256 一致を要求します。配信後は公開 URL からログインなしで画面と API を確認します。

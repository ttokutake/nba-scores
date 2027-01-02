# NBAスコア

日本時間の試合予定・結果、クォーター別得点、選手成績、東西の順位表をスマホで確認するWeb アプリです。ホームチームは左側です。日付は矢印、曜日の列、日付を押して開くカレンダーで選べます。未接続時は日付選択と東西の所属チームだけを利用できます。

[設計・運用](docs/design.md) で、Worker と Durable Object の役割、保存する3つのキーと TypeScript の型、キャッシュの期限・削除条件を確認できます。

## 開発

Node.js は [.node-version](.node-version)、pnpm は [package.json](package.json) の `packageManager` で指定したバージョンを使います。[pnpm-lock.yaml](pnpm-lock.yaml) に従って依存関係をインストールし、開発サーバーを起動します。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

開発用 URL は http://127.0.0.1:3000 です。ポートは固定です。

`pnpm dev` では React の画面を Vite が配信し、`/api/` は Wrangler 同梱の Miniflare で本番と同じ Worker と SQLite Durable Object を実行します。画面と API の変更は自動反映されます。配信用のハッシュ付き資材とヘッダーはビルド後の E2E で確認します。

利用回数・上流の待機期限・選手照合用ダイジェスト・2W 照合情報は `.wrangler/vite/` に残ります。試合や選手の取得結果はメモリだけに保持します。同じ SportAPI キーを使うと提供元の利用枠は本番と共有します。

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

- `pnpm check:files` は Git の追跡対象を調べます。新しいファイルは `git add` してから確認してください。
- `pnpm check` では Biome、`unused-check --files` による未使用ファイルの検査、TypeScript の型検査を実行し、`pnpm test` では [SportAPI の利用枠](docs/design.md#sportapi-の予約を検査する範囲)を Quint の TypeScript バックエンドでシミュレーションしてから Vitest を実行します。CI は Playwright の Chromium を用意するため CHROMIUM_PATH を省略します。
- [CI](.github/workflows/ci.yml) は Wrangler のバージョンが [package.json](package.json) の指定と一致することを確認します。Wrangler で HTML・JS・CSS を埋め込んだ Worker を生成し、配信用の `--no-bundle` でも内容が一致することを確認します。
- Vite のマニフェストに載ったハッシュ付きのメイン JS・CSS と過年度成績 JS だけをブラウザで最長1年再利用します。HTML、API 応答、エラーは保存しません。
- Playwright は配信ファイルをそのまま Miniflare の workerd で動かし、320・390・768px で試験します。上流は合成応答だけを使い、別ホストの拒否、キー未設定、日付操作、再起動後の試合詳細、順位表、上流エラーを確認します。

## データと無料枠

[SportAPI の利用規約](https://sportapi.ai/terms) に従い、画面に必要な項目だけを返します。日程は日本時間の今日から過去365日〜先180日です。選手成績は取得済みの NBA 日程で対象になった試合だけを照会します。Worker の再起動で照合情報が消えた場合、画面から日程を一度だけ読み直します。

- [Free](https://sportapi.ai/pricing) はキーごとに UTC で1日1,000回、月7,000回。毎日と毎月1日の日本時間9時にそれぞれリセットされます。
- 全利用者で1つの SQLite Durable Object を共有します。上流呼び出し前に失敗分も含めて計上し、日950回、月6,800回を上限にします。日50回、月200回の余裕は同じキーを使う開発や他のクライアントも消費します。開発版の計数は本番と別で、同じ作業ディレクトリなら再起動後も保持します。
- UTC 日初の月残枠を当日を含む残日数で割り、小数点以下を切り捨てて日上限をさらに絞ります。31日月の初日は219回です。当日以外の日程と全選手成績、現ロスターはその内数で合計80回まで。当日分と順位表に枠を残します。
- 試合詳細は通常1リクエストで取得します。Worker は選手成績を確認し、両側の現ロスターを並行取得します。共有キャッシュが空なら日程とは別に最大3回です。両チームの試合記録に ID がない選手を末尾に追加します。試合当時の所属や欠場を示すものではありません。チームごとに最長24時間共有し、上記80回の内数でロスターは UTC で1日30回まで。片側の試合記録に選手 ID の欠落があれば、その側の補完は行いません。
- ロスター取得失敗時も試合記録を残します。30秒後（429 は Retry-After 経過後）にチーム名を押し直すか、そのチームに戻るとロスターだけを再取得します。自動再試行はありません。正常な空配列は失敗扱いにしません。
- 自動更新はありません。DO は同じリクエストをまとめ、当日の日程は最長15分、他の日程は30分、順位表は1時間メモリに保持します。上流の保存禁止や短い期限を優先します。64件を超えると期限切れ、次に古い登録から破棄します。[休止](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/)でもキャッシュは失われます。
- 選手成績は通常15分です。終了済みで両チームの主要な個人成績が揃い、合計得点も一致する場合、日程の試合最終更新時刻から3時間以上で1時間、24時間以上で24時間に延ばします。正確な終了時刻は提供されません。日程の再取得で最終更新時刻や得点が変われば、古い成績を使いません。
- 同じタブで同じ日程から詳細を開き直す場合、選手成績とロスターは DO が返した残り時間内だけ再利用します。日程の再取得やページの再読み込みでタブ内の保持分を破棄します。例外として、DO が試合を忘れて日程を自動で読み直すときは、同じ試合・同じ対戦カードでロスターと2W情報がともに有効な側だけ再利用します。
- キャッシュがない場合の SportAPI 取得は日程と順位表が各1回、一覧からの詳細が最大3回、詳細の直リンクは日程を含め最大4回です。両チームの名簿を取得済みなら切替時の追加取得はありません。[失敗時の再取得と通信数](docs/design.md#通信と障害時の動作)も参照してください。
- 上流の429では全経路で待機し、502に変換した失敗は同一経路で30秒間抑制します。SportAPI のレスポンス本体は保存せず、利用回数・待機期限と下記の選手照合用のハッシュ・期限だけを永続化します。再起動、キャッシュ禁止、集中アクセスで共有枠を使い切る場合があります。利用者別の保証はありません。
- [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) のリクエストは1日10万件、CPU は1件10msです。[Durable Objects Free](https://developers.cloudflare.com/durable-objects/platform/pricing/) にも別途1日10万件などの制限があります。静的ファイルも Worker を通り、上流に送らない要求も Cloudflare の枠を使います。

## 選手詳細

試合詳細で選手名を選ぶと、プロフィール、NBAのシーズン平均と直近の成績が開きます。試合記録にない現ロスターの選手も対象です。閉じるボタン・Esc・ブラウザの戻るでチームとスクロール位置を保ちます。IDが欠けた行からは照会しません。

- [SportAPI の選手情報](https://sportapi.ai/docs#bb-players) は選択時に1回まで。試合記録または現ロスターで確認した選手だけが対象です。日・月および追加枠80回の内数で、同時取得をまとめ、配信元が許可すれば共有・タブ内で最長1時間再利用します。有効な生年月日と日本時間での年齢、出生地、SportAPI 表記の出身国を表示し、欠損項目は省きます。出身国は国籍を示すものではありません。
- 同じ選手照会に `stage=all` を指定します。シーズン成績は配信されたチーム・区分別の行を保ち、RS はレギュラー、PO はプレーオフです。成功率は配信値、AST/TO は同じ行の合計同士、両方揃わなければ1試合平均同士の比率です。平均が丸められている場合は概算です。
- 直近の試合は対戦、MIN、PTS、AST、REB、FG%、3P%、BLK、STL の9列で表示し、個別の試合は追加照会しません。配信されない数値や計算できない比率は「–」、欠場行の数値は「-」で表示します。
- 選手照合は確認済みのIDと正規化した氏名のハッシュを組み合わせたダイジェストと期限を、既存の SQLite 製 DO の独立キーに最大1,200件保持します。氏名、ID、試合・選手情報の本文は書き込みません。ハッシュは匿名化を保証しません。再起動後は初回に1回読み、タップだけでは期限を延ばしません。24時間または上流が指定した短い期限で失効し、次回更新時に期限切れを除去します。保存禁止の応答では従来どおりメモリ内の照合だけです。
- 選択した選手の氏名ハッシュを同一オリジンの照会ヘッダーに付け、上流への送信前と応答後に照合します。ヘッダーを送らない旧画面では、試合を再読み込みしてください。成績と名簿で同じ選手を確認した場合、後から届いた短い期限や保存禁止の応答で、既存の有効な保存期限を短縮しません。
- 選手を開いたときに照合切れ（`404 player`）が返った場合だけ、元の成績か選択側の名簿を一度自動で確認します。DO に試合が残っていない場合だけ日程を読み直します。選手のIDと氏名が元のチームで一致すれば、プロフィールを再度要求します。SportAPI は日程・掲載元・プロフィールの合計で最大3回です。照合できなければ試合の再読み込みを案内し、通信失敗や利用上限では自動で繰り返しません。
- ドラフトは写真用の人物照合を再利用し、[英語版Wikipedia寄稿者による指名表を加工した索引](data/README.md)（CC BY-SA 4.0）から表示します。指名後の権利移籍先は含みません。照合できない場合や未掲載の場合は欄を省きます。
- 写真情報はプロフィールを表示してから Worker が [Wikidata](https://www.wikidata.org/) に公開選手名で問い合わせ、英語版の記事名・人物・バスケットボール選手・NBAの識別子・ファイル名を確認します。[Wikimedia Commons](https://commons.wikimedia.org/) のファイル情報で作者と対応ライセンスが確認できる場合のみ、提供された250pxの縮小版をそのまま表示します。ファイルページ・作者・ライセンスへの表示を添えます。対応は CC BY と CC BY-SA の 2.0、2.5、3.0、4.0 です。
- 写真候補が複数あれば、本人確認後の氏名で始まるファイルを推奨順に最大3件、Commonsへ一括照会します。利用条件を満たした候補から撮影日の新しい1枚を表示します。撮影日不明や同日は従来の優先順を維持し、アップロード日は比較に使いません。
- Wikimedia への通信は選手ごとに最大2件のメタデータと画像1件です。画像はブラウザから直接取得します。Worker は取得済みのプロフィールと氏名のハッシュを確認し、同時照会をまとめます。照合した人物IDと写真・帰属情報はプロフィール、Wikimedia双方の保存期限内で最長1時間、共有メモリとタブで再利用します。共有できないプロフィールや退避時は従来のブラウザ照会を使います。429・503は共有処理内で少なくとも60秒、より長い Retry-After があればその間は新規照会を休止します。写真が不明な場合や通信障害時も本文を表示します。

## 現在の2-way契約

試合詳細の選手名に付く 2W は配布名簿の更新時点の契約を示します。Worker で既存のロスター応答に付加し、SportAPI への追加照会は行いません。開発版でも本番とは別に配布名簿を取得します。

- [SportsDataverse のシーズン別名簿](https://github.com/sportsdataverse/sportsdataverse-data/releases/tag/nba_stats_rosters) の `supplemental_status=1` を現在の2-way契約の候補として扱います。試合当時の契約は判定しません。チームと正規化した表示名が両名簿で一意に一致した人に限定します。生年月日の照合や別サービス間の選手IDの比較はしません。
- 共有する Scores が日程などのアクセス時に通常24時間に1度、公開CSVをバックグラウンドで取得します。GitHub REST API は使わず、HTTPS で配布先を限定し、最終応答の Last-Modified、ファイル名、サイズとCSVの形式を検証します。全30チームを検証し、1チーム3人までのチーム・氏名のハッシュと更新・再取得時刻、失敗時の分類だけを別キーに保存します。ハッシュは匿名化を保証しません。CSV更新から36時間または次の取得期限で表示を停止します。初回取得中、異常時、照合不能時は2Wを付けません。
- 取得失敗時は1時間後、連続失敗時は6時間後以降のアクセスで再取得します。配布元が指定した Retry-After が長ければそちらを優先します。ロスター応答の `X-Two-Way-Status` で取得中、CSVの取得失敗、検証エラー、照合結果を区別できます。
- Data: [SportsDataverse (sportsdataverse.org)](https://github.com/sportsdataverse/sportsdataverse-data/releases/tag/nba_stats_rosters), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。配布名簿を上記の方法で加工しています。[利用条件](https://github.com/sportsdataverse/sportsdataverse-data/blob/main/DATA-USE.md) は私的研究を認めています。編纂物のライセンスとは別に、[NBA側の条件](https://www.nba.com/termsofuse) に照らした一般公開の可否は未確認です。

## 本番配信

[GitHub Actions](.github/workflows/ci.yml) から Wrangler で `https://nba-scores.tadatoshi-tokutake.workers.dev/` に直接配信します。ログインは不要です。プレビューと追加ルートは無効です。

配信対象は保護された `main` への push に対する初回実行だけです。配信ジョブは同じコミットから[配信条件](infra/check-main.mjs)と[成果物](scripts/worker-manifest.mjs)の検査スクリプトだけをチェックアウトします。`verify` と CodeQL の成功を確認し、CodeQL の Actions と JavaScript/TypeScript の両ジョブ、workerd で検証した成果物の SHA-256 を照合します。配信直前に `main` が別のコミットに進んでいた場合や Workers Builds のチェックがある場合は停止します。

### 初回設定

1. GitHub で `main` に PR、最新化必須の `verify`、CodeQL のマージ保護を設定し、削除と強制 push を禁止します。CodeQL はエラーとセキュリティ High 以上をブロックします。PR で Dependency Review を確認します。
2. Cloudflare の対象 Worker `nba-scores` で Settings → Build の Git 接続を外し、Workers Builds との二重配信を防ぎます。Settings → Variables and Secrets に `SPORTAPI_KEY` を Secret として登録します。`Scores` は初回配信の SQLite マイグレーションで作成します。
3. GitHub のリポジトリ変数に `CLOUDFLARE_ACCOUNT_ID` を登録します。`main` 限定の Environment `cloudflare-production` に Secret `CLOUDFLARE_DEPLOY_TOKEN` を設定します。[アカウント所有トークン](https://developers.cloudflare.com/workers/authorization/) は Individual Workers の `nba-scores` だけに Editor を付与します。GitHub に SportAPI のキーは渡しません。

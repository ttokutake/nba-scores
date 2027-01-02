# NBAドラフト指名データ

英語版Wikipedia寄稿者による2003〜2026年の「NBA draft」の指名表から、指名年、巡目、全体順位、指名チームを抽出しました。チーム名を当時の略称に変換し、選手記事の転送を解決してWikidataの項目IDを付けました。指名権の没収、トレード注記、記事本文、画像は収録していません。生年で区別される記事には照合用の公開記事名を残しています。

加工した [draft.json](draft.json) は [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) で提供します。再配布時には出典、ライセンスと変更内容の表示を維持し、翻案物には同じライセンスを適用してください。項目IDの出典は [Wikidata（CC0）](https://www.wikidata.org/wiki/Wikidata:Licensing) です。この指定はアプリのコードや選手写真には及びません。

## 出典

リンクは使用した版です。各記事の履歴から寄稿者を確認できます。

[2003](https://en.wikipedia.org/w/index.php?oldid=1390329740) · [2004](https://en.wikipedia.org/w/index.php?oldid=1390329205) · [2005](https://en.wikipedia.org/w/index.php?oldid=1390328834) · [2006](https://en.wikipedia.org/w/index.php?oldid=1390328649) · [2007](https://en.wikipedia.org/w/index.php?oldid=1390328136) · [2008](https://en.wikipedia.org/w/index.php?oldid=1390324136) · [2009](https://en.wikipedia.org/w/index.php?oldid=1390323859) · [2010](https://en.wikipedia.org/w/index.php?oldid=1390323639) · [2011](https://en.wikipedia.org/w/index.php?oldid=1390323538) · [2012](https://en.wikipedia.org/w/index.php?oldid=1390320525) · [2013](https://en.wikipedia.org/w/index.php?oldid=1390317138) · [2014](https://en.wikipedia.org/w/index.php?oldid=1390316885) · [2015](https://en.wikipedia.org/w/index.php?oldid=1390228060) · [2016](https://en.wikipedia.org/w/index.php?oldid=1390226019) · [2017](https://en.wikipedia.org/w/index.php?oldid=1390224818) · [2018](https://en.wikipedia.org/w/index.php?oldid=1390224463) · [2019](https://en.wikipedia.org/w/index.php?oldid=1390221385) · [2020](https://en.wikipedia.org/w/index.php?oldid=1390217642) · [2021](https://en.wikipedia.org/w/index.php?oldid=1390215241) · [2022](https://en.wikipedia.org/w/index.php?oldid=1390213846) · [2023](https://en.wikipedia.org/w/index.php?oldid=1393072387) · [2024](https://en.wikipedia.org/w/index.php?oldid=1392898236) · [2025](https://en.wikipedia.org/w/index.php?oldid=1389565980) · [2026](https://en.wikipedia.org/w/index.php?oldid=1393136536)

## 手動更新

通常のビルドや試合表示では外部の指名表を取得しません。手動更新時に対象年と指名件数を確認し、リポジトリ外に新しい保存先を用意します。

指名表と過年度成績の処理には、[E2E と同じ Chromium](../README.md#検証) を使います。必要なら `CHROMIUM_PATH` を設定してください。記事はオフラインのブラウザで HTML として解析します。外部からの取得は `--fetch` 指定時に Node.js が行います。

```sh
work=$(mktemp -d)
node scripts/prepare-draft.ts "$work/cache" --fetch > "$work/draft.json"
```

[Wikimedia API利用方針](https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_API_Usage_Guidelines) に沿い、識別用のUser-Agentを付けて直列に取得します。エラー時は停止します。429や503ならRetry-Afterに従ってください。保存した応答は `--fetch` なしで再処理できます。応答は公開対象外です。

件数、転送、指名チーム、重複、旧版との差分を確認後、索引を置き換え、Biomeで整形し、上記の版リンクも更新します。指名チームは指名表の先頭にあるチームです。巡目は表の値を使用します。選手が見つからない場合、ドラフト外という判定はしません。

## 過年度成績

[英語版Wikipedia寄稿者によるNBAキャリア表の使用版一覧](career/SOURCES.md)から2021–22以前のレギュラーシーズンとプレーオフを抽出しました。年度・チーム略称・百分率を統一し、移籍時の結合セルを展開して、表の脚注、通算、大学、他リーグを除外しています。記事ごとに誤記や不足があり得ます。試投なし等で値がない場合や不正な率は欠測です。

加工した [career/](career/) の成績索引は [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) で提供します。再配布時には出典・使用版・加工・ライセンスを明示し、翻案物には同じライセンスを適用してください。[Wikidataの構造化データ](https://www.wikidata.org/wiki/Wikidata:Licensing) は CC0 です。これらの指定はコード、写真、SportAPIのデータには及びません。

- `ids.json` はWikidata項目IDからNBA選手IDへの対応です。`qualified.json` は人物確認用に生年を含む公開記事名を保持します。
- `career-*.json` は項目IDの末尾で10分割し、各項目に版番号と成績行を保持します。列は開始年、区分、当時のチーム、GP、MIN、PTS、AST、REB、FG%、3P%、FT%、BLK、STLの順です。POは開催年から1を引いた開始年に揃えます。
- 選手選択時の既存の本人照合とNBA選手IDが一致したときだけ、対応する分割資材を読みます。SportAPIに同年度の行が1件でもあれば、その年度は全区分・全チームで補完しません。

### 同じ版からの再作成

[指名表の更新](#手動更新)と同じ環境を使います。ビルドや試験は外部サイトに接続しません。次の準備処理のみ識別用のUser-Agentを付け、直列で1.15秒以上間隔を空けます。通信エラー時は停止し、429・503等ではRetry-Afterに従います。キャッシュ済みの処理では `--fetch` を外してください。異なる版のキャッシュは混ぜません。

```sh
work=$(mktemp -d)
node scripts/prepare-career.ts "$work/cache" "$work/out" --replay data/career --fetch
pnpm exec biome format --write "$work/out"
diff -ru data/career "$work/out"
```

対象を更新する場合は新しいキャッシュに `sources.json` を用意し、`--replay data/career` を外します。形式は `{"Q32860369":["1628983","Shai Gilgeous-Alexander"]}` です。Wikidataの本人・NBA選手IDと公開記事の対応を確認し、除外理由・版・移籍・数値の異常・ライセンスを確認してから索引を入れ替えます。元のHTML、照合用名簿は収録しません。

## プレイインの区分照合

英語版Wikipedia寄稿者による[大会表の使用版](https://en.wikipedia.org/w/index.php?oldid=1393218719)から、2023～2026年の東西の勝ち上がりとチーム別の試合数を [play-in.json](play-in.json) に転記しました。年はシーズン終了年です。大会表の選手別記事・得点欄は使いません。

[選手記事の使用版一覧](career/SOURCES.md)と同じ版の NBA Playoffs 表から、進出チームで大会のプレイイン試合数を超えた行だけを [playoff-checks.json](playoff-checks.json) に抽出しました。選手・シーズン・当時のチームごとに出場数と1試合平均の得点、リバウンド、アシスト、スティール、ブロックを照合します。各項目の revision は使用版の番号です。選手 ID は [Wikidata（CC0）](https://www.wikidata.org/wiki/Wikidata:Licensing) に由来します。両加工ファイルは [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) で提供します。アプリのコードと配信元の成績は対象外です。

敗退チームの単独行は大会表で確認します。進出チームの2行は、既存の人物照合で生年月日と両IDを確認し、長い方の行だけが本戦記録と一致するときに限り、残る大会試合数以内の行に PI を表示します。重複、欠測、矛盾、照合失敗なら元の区分を維持します。数値・並び・過年度の補完行は変更しません。

### 再生成

大会表の使用版とチーム別の試合数を確認し、既存の過年度成績と同じ版のローカルキャッシュから以下を実行します。新規ダウンロードはありません。選手記事の版が異なる場合は中断します。

```sh
node scripts/prepare-career.ts /path/to/cache data/playoff-checks.json --playoffs data/career
pnpm exec biome format --write data/playoff-checks.json
```

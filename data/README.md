# NBAドラフト指名データ

英語版Wikipedia寄稿者による2003〜2026年の「NBA draft」の指名表から、指名年、巡目、全体順位、指名チームを抽出しました。チーム名を当時の略称に変換し、選手記事の転送を解決してWikidataの項目IDを付けました。指名権の没収、トレード注記、記事本文、画像は収録していません。生年で区別される記事には照合用の公開記事名を残しています。

加工した [draft.json](draft.json) は [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) で提供します。再配布時には出典、ライセンスと変更内容の表示を維持し、翻案物には同じライセンスを適用してください。項目IDの出典は [Wikidata（CC0）](https://www.wikidata.org/wiki/Wikidata:Licensing) です。この指定はアプリのコードや選手写真には及びません。

## 出典

リンクは使用した版です。各記事の履歴から寄稿者を確認できます。

[2003](https://en.wikipedia.org/w/index.php?oldid=1390329740) · [2004](https://en.wikipedia.org/w/index.php?oldid=1390329205) · [2005](https://en.wikipedia.org/w/index.php?oldid=1390328834) · [2006](https://en.wikipedia.org/w/index.php?oldid=1390328649) · [2007](https://en.wikipedia.org/w/index.php?oldid=1390328136) · [2008](https://en.wikipedia.org/w/index.php?oldid=1390324136) · [2009](https://en.wikipedia.org/w/index.php?oldid=1390323859) · [2010](https://en.wikipedia.org/w/index.php?oldid=1390323639) · [2011](https://en.wikipedia.org/w/index.php?oldid=1390323538) · [2012](https://en.wikipedia.org/w/index.php?oldid=1390320525) · [2013](https://en.wikipedia.org/w/index.php?oldid=1390317138) · [2014](https://en.wikipedia.org/w/index.php?oldid=1390316885) · [2015](https://en.wikipedia.org/w/index.php?oldid=1390228060) · [2016](https://en.wikipedia.org/w/index.php?oldid=1390226019) · [2017](https://en.wikipedia.org/w/index.php?oldid=1390224818) · [2018](https://en.wikipedia.org/w/index.php?oldid=1390224463) · [2019](https://en.wikipedia.org/w/index.php?oldid=1390221385) · [2020](https://en.wikipedia.org/w/index.php?oldid=1390217642) · [2021](https://en.wikipedia.org/w/index.php?oldid=1390215241) · [2022](https://en.wikipedia.org/w/index.php?oldid=1390213846) · [2023](https://en.wikipedia.org/w/index.php?oldid=1393072387) · [2024](https://en.wikipedia.org/w/index.php?oldid=1392898236) · [2025](https://en.wikipedia.org/w/index.php?oldid=1389565980) · [2026](https://en.wikipedia.org/w/index.php?oldid=1393136536)

## 手動更新

通常のビルドや試合表示では外部の指名表を取得しません。更新時のみ Python 3.10 以上と lxml のある環境で、対象年と指名件数を確認し、リポジトリ外に新しい保存先を用意します。

```sh
work=$(mktemp -d)
python3 scripts/prepare-draft.py "$work/cache" --fetch > "$work/draft.json"
```

[Wikimedia API利用方針](https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_API_Usage_Guidelines) に沿い、識別用のUser-Agentを付けて直列に取得します。エラー時は停止します。429や503ならRetry-Afterに従ってください。保存した応答は `--fetch` なしで再処理できます。応答は公開対象外です。

件数、転送、指名チーム、重複、旧版との差分を確認後、索引を置き換え、Biomeで整形し、上記の版リンクも更新します。指名チームは指名表の先頭にあるチームです。巡目は表の値を使用します。選手が見つからない場合、ドラフト外という判定はしません。

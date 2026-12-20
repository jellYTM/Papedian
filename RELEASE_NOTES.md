## Papedian 1.0.0

PDF、読書メモ、翻訳用ノートをまとめて管理し、参考文献を Obsidian の標準グラフでたどれる初回リリースです。

- PDF を取り込んで、原本と翻訳用ノートへのリンクを作成できます。翻訳は手動です。
- 参考文献を手入力するか、Crossref から取得できます。まだ手元にない論文もグラフに表示できます。
- 著者、出版年、所蔵・読書状況でグラフを色分けできます。
- 画面内のメタノートを著者とタグで分類し、共通する著者やタグを持つ引用先ノートにも色を付けられます。

### 初めて使う方へ

Obsidian 1.5.7 以降が必要です。添付の `main.js`、`manifest.json`、`styles.css` を保管庫の `.obsidian/plugins/papedian/` に置き、再起動して Papedian を有効にします。左リボンの一覧から **【初期設定】論文用フォルダとテンプレートを作る** を実行してください。

取り込み時に原本を移動します。まずテスト用保管庫で PDF のコピーをお試しください。Crossref 照会は初期状態で無効です。有効にすると DOI を送信します。引用先 DOI の照会は別途選択できます。グラフの操作は Obsidian の内部 API に依存します。

[使い方と注意点](https://github.com/jellYTM/Papedian/blob/1.0.0/README.md) · [不具合の報告](https://github.com/jellYTM/Papedian/issues)

### English

Manage papers and reading notes, link citations, and color the graph by author, year, or reading status. The interface is in Japanese. Try a copy of a PDF in a test vault first, as imports move the original. Crossref lookups are optional and send DOIs only when enabled. See the [English quick start](https://github.com/jellYTM/Papedian/blob/1.0.0/README.md#english-quick-start).

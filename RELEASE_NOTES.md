## Papedian 0.9.0

PDF、読書メモ、翻訳用ノートをまとめて管理し、参考文献を Obsidian の標準グラフでたどれる初回ベータ版です。

- PDF を取り込んで、原本と翻訳用ノートへのリンクを作成できます。翻訳は手動です。
- 参考文献を手入力するか、Crossref から取得できます。まだ手元にない論文もグラフに表示できます。
- 著者、出版年、所蔵・読書状況でグラフを色分けできます。
- 画面内のメタノートを著者とタグで分類し、共通する著者やタグを持つ引用先ノートにも色を付けられます。

### BRAT でのインストール

1. テスト用保管庫でコミュニティプラグイン「BRAT」をインストールして有効にします。
2. BRAT の設定で **Add beta plugin** を選び、`https://github.com/jellYTM/Papedian` を入力します。
3. バージョン `0.9.0` を選んで追加し、Papedian を有効にします。
4. 左リボンの一覧から **【初期設定】論文用フォルダとテンプレートを作る** を実行します。

グラフのタグ階層は「テキストで編集」から、1行に1タグ、半角スペース2個で1階層ずつ字下げして編集できます。既存の保管庫に導入する前にバックアップを取ってください。

### 手動でインストールする場合

Obsidian 1.5.7 以降が必要です。添付の `main.js`、`manifest.json`、`styles.css` を保管庫の `.obsidian/plugins/papedian/` に置き、再起動して Papedian を有効にします。左リボンの一覧から **【初期設定】論文用フォルダとテンプレートを作る** を実行してください。

取り込み時に原本を移動します。まずテスト用保管庫で PDF のコピーをお試しください。Crossref 照会は初期状態で無効です。有効にすると DOI を送信します。引用先 DOI の照会は別途選択できます。グラフの操作は Obsidian の内部 API に依存します。

[使い方と注意点](https://github.com/jellYTM/Papedian/blob/0.9.0/README.md) · [不具合の報告](https://github.com/jellYTM/Papedian/issues)

### English

This beta is available through BRAT. Add `jellYTM/Papedian` and select `0.9.0`. Manage papers and reading notes, link citations, and color the graph by author, year, or reading status. The interface is in Japanese. Try a copy of a PDF in a test vault first, as imports move the original. Crossref lookups are optional and send DOIs only when enabled. See the [English quick start](https://github.com/jellYTM/Papedian/blob/0.9.0/README.md#english-quick-start).

## Papedian 0.9.2

論文の登録、参考文献の照合、グラフでの検索を改善したベータ版です。

### 0.9.2 のグラフ設定

- **【グラフ設定の管理】グラフ設定の保存・履歴表示** に `base` を追加しました。**呼び出す** を押すと翻訳ノートや添付ファイルを隠して、論文の引用関係を見渡せます。
- `base` は通常の名前付き設定と同じように扱えます。既存の同名設定や現在のグラフ表示は変更しません。

### 0.9.0 からのその他の変更

- 論文を取り込むと、新しいタブにメタノートが開きます。引用ノートを開いているときは手元の原本をその文献に紐付けられます。
- Crossref の照会やクラスターの設定を専用タブで行えます。ほかのノートを開いても処理や入力が続きます。作業タブを閉じると未確定の入力は破棄されます。
- 参考文献は、引用元のメタノートで **【補完・修復】この論文の参考文献を手動で追加** を選び、1行に1件「論文名｜DOI」を入力して登録できます。DOI が不明なら論文名だけでも追加できます。
- 原本がない文献は `99_refs/` で管理します。旧未所蔵メタの移行は一括補完で対象を確認してから実行できます。
- 論文一覧は右サイドバーに自動表示されます。**設定 → Papedian → 右サイドバーに論文一覧を常に表示** で変更できます。
- グラフではタグの別名をまとめ、画面内の論文数に合わせて表示階層を選びます。検索したファイルの周囲には30秒間、波紋が表示されます。
- コマンド一覧を整理しました。グラフの共有操作は **グラフ設定の保存・履歴表示** に統合しました。

### 更新前に

保管庫をバックアップしてから更新してください。引用が所蔵済みの論文へ切り替わった後、ほかの参照やメモがない自動生成の引用ノートを保管庫のゴミ箱へ移動する場合があります。

### BRAT でのインストール

1. テスト用保管庫でコミュニティプラグイン「BRAT」をインストールして有効にします。
2. BRAT の設定で **Add beta plugin** を選び、`https://github.com/jellYTM/Papedian` を入力します。
3. バージョン `0.9.2` を選んで追加し、Papedian を有効にします。
4. 左リボンの一覧から **【初期設定】保管庫にPapedianを設定** を実行します。

グラフのタグ階層は「テキストで編集」から、1行に1タグ、半角スペース2個で1階層ずつ字下げして編集できます。既存の保管庫に導入する前にバックアップを取ってください。

### 手動でインストールする場合

Obsidian 1.5.7 以降が必要です。添付の `main.js`、`manifest.json`、`styles.css` を保管庫の `.obsidian/plugins/papedian/` に置き、再起動して Papedian を有効にします。左リボンの一覧から **【初期設定】保管庫にPapedianを設定** を実行してください。

取り込み時に原本を移動します。まずテスト用保管庫で PDF のコピーをお試しください。Crossref 照会は初期状態で無効です。有効にすると DOI を送信します。引用先 DOI の照会は別途選択できます。グラフの操作は Obsidian の内部 API に依存します。

[使い方と注意点](https://github.com/jellYTM/Papedian/blob/0.9.2/README.md) · [不具合の報告](https://github.com/jellYTM/Papedian/issues)

### English

This beta is available through BRAT. Add `jellYTM/Papedian` and select `0.9.2`. Manage papers and reading notes, link citations, and color the graph by author, year, or reading status. The interface is in Japanese. Try a copy of a PDF in a test vault first, as imports move the original. Crossref lookups are optional and send DOIs only when enabled. See the [English quick start](https://github.com/jellYTM/Papedian/blob/0.9.2/README.md#english-quick-start).

# Papedian コマンド文言の編集表

開発版とベータ版 0.9.1 で登録しているコマンドです。番号と修正案を伝えるか、「修正案」欄に新しい名前を記入してください。表の編集だけではコマンド名は変わりません。

入口は **【一覧】コマンド一覧を開く** です。番号は一覧での表示順に合わせています。コマンドIDはホットキーなどに使うため、名前を変えても維持します。

| 番号 | 現在のコマンド名 | 修正案 | コマンドID |
|---:|---|---|---|
| 00 | 【一覧】コマンド一覧を開く |  | `open-grouped-menu` |
| 01 | 【初期設定】保管庫にPapedianを設定 |  | `setup-vault` |
| 02 | 【論文の追加】00_inboxの論文のPDFを取り入れる |  | `make-new-directory` |
| 03 | 【書誌情報の登録】DOI から書誌情報と参考文献を取得 |  | `fetch-paper-metadata` |
| 04 | 【関連ファイルの表示】この論文の資料とリンク先を左に開く |  | `show-paper-files` |
| 05 | 【グラフ設定の管理】グラフ設定の保存・履歴表示 |  | `graph-settings-history` |
| 06 | 【グラフの検索】グラフ内でファイルを検索 |  | `highlight-graph-file` |
| 07 | 【グラフの表示】クラスター表示の設定 |  | `manage-graph-clusters` |
| 08 | 【グラフの表示】タグからクラスタ名を表示・非表示にする |  | `toggle-graph-clusters` |
| 09 | 【グラフの色分け】著者ごとに色を指定 |  | `color-graph-by-author` |
| 10 | 【グラフの色分け】出版年をグラデーションで表示 |  | `color-graph-by-year` |
| 11 | 【グラフの色分け】所蔵状況と既読・未読を区別 |  | `color-graph-by-status` |
| 12 | 【補完・修復】すべてのファイルの書誌情報・参考文献・PDFと翻訳へのリンクを一括補完 |  | `batch-complete-papers` |
| 13 | 【補完・修復】(meta)ファイルに、PDFと(translate)ファイルへのリンクを補完 |  | `repair-paper-links` |
| 14 | 【補完・修復】この論文の参考文献を手動で追加 |  | `import-paper-references` |
| 15 | 【補完・修復】DOI のない引用をタイトルで照合する |  | `match-citations-without-doi` |
| 16 | 【補完・修復】参考文献の内部リンクを確認・修正 |  | `audit-citation-links` |
| 17 | 【補完・修復】孤立した(ref)ファイルを確認・整理 |  | `cleanup-retired-refs` |

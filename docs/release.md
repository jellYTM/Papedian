# Papedian のリリース手順

## 公開前

- [ ] 最新の変更と新規ファイルを含め、公開する差分を確認する。個人の保管庫、PDF、設定の data.json は含めない。
- [ ] manifest.json と package.json のバージョン、versions.json の最低対応版、RELEASE_NOTES.md の見出しとリンクを更新する。
- [ ] Node.js 24 で下記を実行する。本番ビルドの起動確認には Obsidian の模擬 API を使う。

```sh
npm ci
npm test
npm run lint
npm run build
npm run check:release
```

## テスト保管庫での実機確認

使用した OS と Obsidian のバージョンを記録する。特に最低対応版とモバイル環境での差異を確認する。

- [ ] 新規保管庫の `.obsidian/plugins/papedian/` に配布用3ファイルだけを置いて有効化する。左リボンとコマンドパレットからジャンル一覧を開く。日本語入力で絞り込む。
- [ ] 初期設定後にテンプレートを編集して再実行し、編集が残ることを確認する。
- [ ] サブフォルダの同名 PDF、長い日本語名、短縮後の同名ファイルを試す。衝突時に原本を保持し、改名後に再試行できることを確認する。Source と Translation から各ファイルを開く。
- [ ] オフラインで同じ文献を2本のメタノートに手動登録し、グラフで同じ引用先につながることを確認する。後から同一 DOI の所蔵ノートを追加し、リンク更新と手書きメモの保持を確認する。
- [ ] 公開済み論文の DOI で Crossref 照会を試し、結果の修正とキャンセルを確認する。引用先の照会は別に有効化する。
- [ ] グラフの色分け、ハイライト解除、再起動後の設定復元、左右サイドバーとプラグインの無効化・再有効化を確認する。

## 配布と申請

1. 公開するコミットを GitHub の既定ブランチに反映し、CI を確認する。タグ名は manifest.json の version と一致させる（例 `1.0.0`）。タグを push すると GitHub Actions がドラフトを作る。
2. ドラフトの説明文と個別添付の `main.js`、`manifest.json`、`styles.css` を確認してリリースを公開する。
3. 初回は [公式の申請手順](https://docs.obsidian.md/plugins/releasing/submit-plugin) に従い、[Obsidian Community](https://community.obsidian.md/) で GitHub アカウントを連携する。Plugins → New plugin で https://github.com/jellYTM/Papedian を入力する。
4. 作者が[開発者ポリシー](https://docs.obsidian.md/community-directory/developer-policies)と保守の意思を確認して申請する。自動審査で修正が必要ならバージョンを上げて再リリースする。審査結果と Publish の状態を確認する。

# Papedian 開発ガイド

Papedian は論文原本・メタノート・翻訳ノートを整理し、引用を Obsidian のグラフにつなぐコミュニティプラグイン。リポジトリの範囲はプラグインディレクトリで、保管庫の論文・テンプレートは別管理。利用者向けの操作手順は README.md にある。

## 別端末で再開する

保管庫の `.obsidian/plugins/` で初回は `git clone https://github.com/jellYTM/Papedian.git papedian` を実行し、papedian フォルダを開く。既存の clone では `git status --short --branch` で作業中の変更を確認する。別端末に届くのはコミットしてリモートに push した変更まで。新規の TypeScript ファイルやテストもコミット対象に含める。

Node.js 24 と同梱の npm を使う（Windows の nvm 環境でも `npm` でよい）。リポジトリ直下で以下を実行する。

```sh
npm ci
npm test
npm run lint
npm run build
```

`npm run dev` でビルドを監視できる。Obsidian はプラグイン直下の `main.js` を読み込むため、pull 後も再ビルドし、**設定 → コミュニティプラグイン**で Papedian を再読み込みする。保管庫の外で開発した場合はビルドした main.js、manifest.json、styles.css をテスト保管庫のプラグインフォルダへ配置する。

Git で共有するのは src/、tests/、ドキュメント、manifest.json、versions.json、styles.css、package.json、package-lock.json、ビルド・lint・CI 設定。main.js、node_modules/、ソースマップ、IDE のローカルファイル、Obsidian の設定 data.json は .gitignore の対象。各端末で Crossref と引用先 DOI の照会設定を確認する。

## 保管庫の構成と取り込み

```text
00_inbox/                                     取り込み元。サブフォルダも対象
01_meta/(meta)<保存名>.md                     論文の書誌情報、読書メモ、引用元ノート
02_assets/00_template_directory/(translate).md
02_assets/<保存名>/<保存名>.pdf               取り込み後の原本（PDF の例）
02_assets/<保存名>/(translate)<保存名>.md     翻訳先
99_refs/(ref)<論文名>.md                     引用先の書誌情報
99_templates/meta_template.md                 メタノートの雛形
```

- **【初期設定】論文用フォルダとテンプレートを作る**（`setup-vault`）は `src/setup.ts` で不足するフォルダとテンプレートだけを作成する。既存のカスタマイズは保持する。
- **【論文の追加】原本から論文ノートを作る**（`make-new-directory`）で選んだ TFile をパスで扱う。テンプレートと保存先を検証し、テンプレートの子ファイル・空フォルダも複製する。メタノートと翻訳ノートの準備後に原本を移動する。衝突・同時実行・失敗後の再試行で原本、既存ノート、処理中の手編集を保護する。
- 保存名は拡張子を除いた原本名から作る。日本語、空白、括弧などを残し、Windows の禁止文字や内部リンクと衝突する記号、先頭のドット、末尾の空白・ドットを除く。Windows 予約名には先頭にアンダースコアを付ける。上限は64 UTF-16単位。Windows の絶対パスが取得できる場合は、翻訳先のパスが259単位以内に収まるよう末尾をさらに短縮する。取り込み先が既存なら中断する。改名時は元のファイル名を `original_filename` に保持する。古い保存先や引用先を一括改名しない。
- 新規取り込み時に YAML 直下の `# Links` の `- Source:` と `- Translation:` を自動記入する。**【補完・修復】原本と翻訳へのリンクを補う**（`repair-paper-links`）は既存ノート向け。原本・翻訳先を特定し、空欄だけを補う。手入力リンクや本文を維持する。

## 書誌情報と参考文献

- **【書誌情報の登録】DOI から書誌情報と参考文献を取得する**（`fetch-paper-metadata`）。設定 `crossrefEnabled` は初期値 false。有効時は新規取り込み後にも確認画面を開く。メタノートの DOI を優先し、空なら原本 PDF の文書情報と先頭ページを端末内で読む。候補選択・手入力に対応する。Crossref に送るのは DOI。取得結果の確認後、`title`、`author`、`year`、`journal`、`Doi` の空欄を補完し、個別・一括の確認画面で明示的に修正した書誌項目も更新する。手入力や照会中の変更を守り、通信失敗が原本取り込みを取り消さないようにする。
- **【補完・修復】この論文の参考文献を追加する**（`import-paper-references`）。Crossref の参考文献配列と手動貼り付け（1行1件、文献番号｜引用文字列｜DOI）を受け付ける。貼り付けはオフラインで利用可能。API から0件返っても「論文に引用がない」とは判定できない。
- 確認後、引用する側のメタノートの `# References` に内部リンクを記録する。照合には正規化した DOI、なければ正規化した引用文字列を使う。同じ DOI の実ノートが一意ならそこにリンクする。既定は 99_refs/ の引用先ノートで、**既存ノートを選ぶ**・**未所蔵にする** は手動選択。グラフで未作成ノードを見るには **既存のファイルのみ** をオフにする。
- 旧形式の未作成リンクは `01_meta/(ref)…` と識別用 HTML コメントを使う。明示的な変換で 99_refs/ に実体化する。再取り込み時の重複防止、後から実ノートを特定できた場合のリンク更新、旧形式の行との互換性を維持する。**【論文の追加】未所蔵ノートに原本を取り込む**（`attach-unowned-paper`）は明示的に作ったノートを再利用する。通常の取り込みでも PDF の DOI と未所蔵ノートが一意に一致すれば再利用する。
- **今後の開発**。翻訳先 Markdown の作成・リンクは実装済み。Gemini／Codex によるワンクリック翻訳は未実装。
- **【補完・修復】DOI のない引用をタイトルで照合する**（`match-citations-without-doi`）はタイトル・著者・年・掲載誌から候補を提示する。ユーザーが選んだ引用元のみ付け替える。

## コードの入口

| 対象 | ファイル |
|---|---|
| ライフサイクル、コマンド登録、設定 | src/main.ts、src/settings.ts |
| 原本の選択、取り込み、ロールバック | src/inbox-picker.ts、src/import-paper.ts |
| 保存名、Links 欄の生成・補完 | src/paper-files.ts、src/repair-paper-links.ts |
| DOI 判定、PDF 抽出、API、プロパティ更新、確認画面 | src/metadata/{doi,pdf,crossref,note,modal}.ts |
| 引用の取り込み、描画、照合、未所蔵ノートへの追加 | src/references/{citation,modal,section,unresolved,holding}.ts |
| 模擬保管庫での回帰テスト | tests/import-paper.test.mjs、tests/metadata.test.mjs、tests/references.test.mjs |

## 実装・検証・リリース

- TypeScript strict、Obsidian の型定義、npm、esbuild を使用する。main.ts はライフサイクルとコマンド登録に集中させ、機能ごとに分割する。200〜300行を超えるファイルは責務を見直す。小さくブラウザ互換の依存を優先し、実行時依存は main.js にバンドルする。
- コマンド ID とプラグイン ID `papedian` は安定させる。設定は loadData/saveData と設定タブで扱う。現在の minAppVersion は 1.5.7。新 API には必要なバージョンのガードを設ける。isDesktopOnly は false。モバイルで使えない API や大量メモリ消費に注意し、可能なら iOS・Android でも確認する。
- 起動時の重い処理や過剰な全保管庫走査を避ける。イベント・DOM・タイマーは register 系 API で解除し、非同期処理の失敗・再実行・アンロードを扱う。
- 保管庫内の必要なデータだけを扱い、既定はオフライン。外部サービスの追加時は送信内容・リスクを README と設定に明記し、明示的な同意を得る。隠れたテレメトリ、リモートコード実行、独自の自動更新を導入しない。UI は短く操作が分かる文言にし、英語は sentence case とする。
- 上記の自動テストに加え、テスト保管庫ではサブフォルダの同名原本、長い日本語名、短縮後の衝突、失敗後の再試行、Source と Translation のクリックを確認する。引用では2本の論文が同じ未作成ノードを指すこと、後から所蔵ノートへ結び直されることを確認する。模擬テストと実機確認は区別して報告する。
- CI は push／PR で Node.js 20・22・24 によるビルド、テスト、lint を実行する。リリース時は manifest.json の SemVer と versions.json の最低対応版を揃え、先頭に v を付けずバージョンと一致するタグを使う。タグ push のワークフローは Node.js 24 でビルドし、main.js、manifest.json、styles.css（存在時）を個別添付したドラフトリリースを作る。公開時は Obsidian の開発者ポリシーとコミュニティカタログの指針に従う。

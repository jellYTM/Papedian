# Papedian

Obsidian のコマンドパレットで **Make new directory** を選び、`00_inbox/` 配下の論文をパスで選択します。

事前に `02_assets/00_template_directory/(translate).md`、`99_templates/meta_template.md`、保存先の `01_meta/` を用意してください。

たとえば `00_inbox/未読/A.pdf` を選ぶと、テンプレート一式が `02_assets/A/` に複製されます。翻訳用ノートは `(translate)A.md`、メタノートは `01_meta/(meta)A.md` です。両方の準備が済んでから原本を `02_assets/A/A.pdf` に移動します。

保存先がすでにある場合は取り込みを中止します。失敗時は通知で原因を確認し、解消してから再実行してください。後片付けできなかった場合は確認が必要なパスも表示します。

メタノートの **Links** には原本と翻訳ノートへのリンクが自動で入ります。古いメタノートを開いて **原本と翻訳ノートのリンクを補完** を実行すると、従来の保存先から空欄を補えます。フォルダ・メタノート・原本・翻訳ノートの保存名には日本語や空白を含む元の名前を使います。禁止記号などを除去し、長い名前は先頭から最大64 UTF-16単位まで残します。Windows では保管庫の場所に合わせてさらに短縮します。改名時はメタノートの `original_filename` に元のファイル名を記録し、短縮後の保存先が既にある場合は取り込みを中止します。既存の論文フォルダは引き続き利用できます。

## 書誌情報を補完する

Obsidian 1.5.7 以降で **設定 → Papedian → Crossref から書誌情報を取得** を有効にすると、取り込み後に書誌情報の確認画面が開きます。既存の論文では `01_meta/` のメタノートを開き、コマンドパレットから **論文の書誌情報を取得** を選んでください。

メタノートの `Doi` を優先し、空欄なら原本 PDF の文書情報と先頭ページから候補を探します。原本はテンプレートの **Source** リンク、または取り込み先の同名 PDF から特定します。候補が複数ある場合は選択でき、スキャン PDF などから見つからない場合は DOI を入力できます。確認画面でタイトル、著者（1行1名）、出版年（4桁）、掲載誌を修正して **書誌情報を反映** を選びます。記入済みの項目にはノートの値、空欄には取得した候補が表示されます。候補を空にすると取り込みを省けます。既存の値を編集するとその項目が更新されます。

外部照会は初期状態で無効です。有効にすると書誌情報の取得時に DOI が Crossref に送られ、先方に照会した論文と接続元 IP アドレスが伝わります。PDF の解析は端末内で行います。照会失敗時も取り込み済みの原本とメタノートは利用できます。[Crossref REST API](https://www.crossref.org/documentation/retrieve-metadata/rest-api/)

## 既存の論文を一括で補完する

Crossref の設定を有効にし、**論文情報・参考文献・リンクを一括補完** を実行します。

1. `01_meta/` のメタノートがファイル名順に並びます。登録済み DOI を優先し、未登録なら PDF を端末内で調べ、一意の候補を入力欄に表示します。候補は確認・修正できます。空欄の行はすべての処理から外れます。登録済み DOI の欄を空にしても、ノート内の DOI は保持されます。
2. **Crossref に照会して確認** を選びます。書誌情報と参考文献が記入済みの論文は外部照会を省きます。論文ごとの行を開くと、書誌情報を修正し、候補の参考文献を確認できます。
3. **一括で反映** を選ぶと、書誌情報の空欄と未記入の `# References` を補完し、各論文の原本 PDF と翻訳ノートへのリンクも補完します。各行に処理結果が表示されます。通信失敗時も、その行のリンクは個別に確認します。途中で閉じると残りの処理を止めます。

## 参考文献をグラフにつなぐ

`01_meta/` の引用元ノートで **参考文献を取り込む** を実行します。Crossref の設定が有効なら、そのノートの DOI を照会して候補を表示します。取得できない文献は1行1件で貼り付けて **候補に追加** を選びます。Gemini などへの指示例は「参考文献を掲載順に、文献番号｜引用文字列｜DOI の形式で転記してください。記載のない DOI は空欄にしてください」です。貼り付けはオフラインでも使えます。

件数を確認して反映すると、引用元の `# References` にリンクを追加します。登録済みの論文に一意に一致すればメタノートへ、それ以外は専用フォルダの `99_refs/(ref)論文名.md` へリンクします。同じ DOI の引用先ノートを複数の論文で共有します。DOI がない文献は正規化した引用文字列で照合し、別文献のファイル名が衝突した場合は連番を付けます。

以前の未作成リンク（`01_meta/(ref)…`）には **引用先を専用フォルダに保存・補完** を実行します。Papedian が管理する引用行が対象です。対象の件数を確認してから `99_refs/` にノートを作り、リンクを付け替えます。表示名と引用元の本文は変わりません。途中で止めても、再実行すると続きから処理します。後から同じ DOI を持つメタノートが一意に特定できた場合は、引用リンクをそのノートへ張り替えます。引用先ノートに書いたメモは `99_refs/` に残ります。**既存ノートを選ぶ** と **未所蔵にする** は、手動でメタノートを指定・作成したい場合に利用できます。

**設定 → Papedian** の **Crossref から書誌情報を取得** と **引用先の DOI も Crossref に照会** を両方有効にすると、参考文献の取り込み・一括補完・未作成リンクの変換時に、引用先の DOI を順に Crossref に送ってタイトル、著者、出版年、掲載誌を取得します。問い合わせた文献と接続元 IP が Crossref に伝わります。照会は1件ずつ、0.5秒以上の間隔を空けて送ります。Crossref が混雑（HTTP 429）や障害（HTTP 5xx）を返した場合や接続できない場合は、残りの照会を中止して通知します。初期設定では引用文字列に含まれる書誌情報だけでノートを作ります。通信失敗後も引用を保存し、**引用先を専用フォルダに保存・補完** で再照会できます。後から照会した既存ノートはプロパティを補完し、ファイル名と編集済みの値を維持します。

後から PDF を入手したら、未所蔵ノートで **未所蔵ノートに原本を取り込む** を選びます。通常の取り込みでも PDF の DOI 候補と未所蔵ノートが一意に一致すれば、そのノートを使います。どちらも元の引用リンクを維持します。

## Obsidian 標準グラフで引用を見る

コマンド **標準グラフを出版年で色分け** を実行すると、`01_meta/` と `99_refs/` のノートの `year`（4桁）を読み取り、標準グラフに検索式と色を設定します。**開始年** と **終了年** で範囲を指定でき、開始年を青、終了年を赤として、範囲内の出版年ごとに経過年数に応じた色を割り当てます。範囲外の論文には色を付けません。**全期間** を押すと登録済みの最古から最新までに戻ります。指定した範囲は次回の初期値になります。開始年と終了年が同じ場合は中間色です。論文の追加や出版年の修正後は再実行してください。自動生成したグループを先頭に置き、手動グループの相対順序と他の表示設定を維持します。年が未入力の論文と未作成リンクは出版年グループの対象外です。

グラフビュー右上の設定を開き、フィルタに `(path:"01_meta/" OR path:"99_refs/")` を指定します。**表示 → 矢印**をオンにすると、引用元のメタノートから引用先に矢印が向きます。メタノート間に手動で張ったリンクも同じ形式で表示されます。

翻訳ノートだけをグラフから隠したい場合は、グラフの検索フィルタに `-path:"02_assets/"` を指定すると、資産フォルダの翻訳ノートと原本が非表示になります。原本 PDF は残して翻訳ノートだけを非表示にするには `-file:"(translate)"` を使います。メタノートの Translation リンクは引き続きクリックできます。

**標準グラフを所蔵・既読で色分け** では、読んだ論文（`01_meta/` のうち `status` が `read` で始まるもの。`reading` は除く）、持っている論文（`01_meta/` のメタノート）、持っていない文献（`99_refs/`）に色を付けます。種類ごとにオン・オフと色を選べ、各種類の件数も表示します。読んだ論文の色は、持っている論文の色より優先されます。

**標準グラフを著者で色分け** で著者名を検索し、複数の著者を選びます。各著者の色見本を押すと色を変更できます。**グラフに反映** を押すと、選んだ著者が1人だけ含まれる論文はその色、複数人が含まれる論文は各色の RGB 平均で表示します。たとえば赤と青を選んだ場合、その2人の共著論文は紫になります。出版年別・著者別・所蔵と既読別を切り替えると、前回 Papedian が生成したグループを置き換えます。

## First time developing plugins?

Quick starting guide for new plugin devs:

- Check if [someone already developed a plugin for what you want](https://obsidian.md/plugins)! There might be an existing plugin similar enough that you can partner up with.
- Make a copy of this repo as a template with the "Use this template" button (login to GitHub if you don't see it).
- Clone your repo to a local development folder. For convenience, you can place this folder in your `.obsidian/plugins/your-plugin-name` folder.
- Install NodeJS, then run `npm i` in the command line under your repo folder.
- Run `npm run dev` to compile your plugin from `src/main.ts` to `main.js`.
- Make changes to `src/main.ts` (or create new `.ts` files). Those changes should be automatically compiled into `main.js`.
- Reload Obsidian to load the new version of your plugin.
- Enable plugin in settings window.
- For updates to the Obsidian API run `npm update` in the command line under your repo folder.

## Releasing new releases

- Update your `manifest.json` with your new version number, such as `1.0.1`, and the minimum Obsidian version required for your latest release.
- Update your `versions.json` file with `"new-plugin-version": "minimum-obsidian-version"` so older versions of Obsidian can download an older version of your plugin that's compatible.
- Create new GitHub release using your new version number as the "Tag version". Use the exact version number, don't include a prefix `v`. See here for an example: https://github.com/obsidianmd/obsidian-sample-plugin/releases
- Upload the files `manifest.json`, `main.js`, `styles.css` as binary attachments. Note: The manifest.json file must be in two places, first the root path of your repository and also in the release.
- Publish the release.

> You can simplify the version bump process by running `npm version patch`, `npm version minor` or `npm version major` after updating `minAppVersion` manually in `manifest.json`.
> The command will bump version in `manifest.json` and `package.json`, and add the entry for the new version to `versions.json`

## Adding your plugin to the community plugin list

- Check the [plugin guidelines](https://docs.obsidian.md/Plugins/Releasing/Plugin+guidelines).
- Publish an initial version.
- Make sure you have a `README.md` file in the root of your repo.
- Make a pull request at https://github.com/obsidianmd/obsidian-releases to add your plugin.

## How to use

- Clone this repo.
- Make sure your NodeJS is at least v18 (`node --version`).
- `npm i` to install dependencies.
- `npm run dev` to start compilation in watch mode.

## Manually installing the plugin

- Copy over `main.js`, `styles.css`, `manifest.json` to your vault `VaultFolder/.obsidian/plugins/your-plugin-id/`.

## Improve code quality with eslint

- [ESLint](https://eslint.org/) is a tool that analyzes your code to quickly find problems. You can run ESLint against your plugin to find common bugs and ways to improve your code.
- This project already has eslint preconfigured, you can invoke a check by running`npm run lint`
- Together with a custom eslint [plugin](https://github.com/obsidianmd/eslint-plugin) for Obsidan specific code guidelines.
- A GitHub action is preconfigured to automatically lint every commit on all branches.

## Funding URL

You can include funding URLs where people who use your plugin can financially support it.

The simple way is to set the `fundingUrl` field to your link in your `manifest.json` file:

```json
{
	"fundingUrl": "https://buymeacoffee.com"
}
```

If you have multiple URLs, you can also do:

```json
{
	"fundingUrl": {
		"Buy Me a Coffee": "https://buymeacoffee.com",
		"GitHub Sponsor": "https://github.com/sponsors",
		"Patreon": "https://www.patreon.com/"
	}
}
```

## API Documentation

See https://docs.obsidian.md

import type Papedian from './main';
import { App, debounce, ItemView, Notice, requireApiVersion, TFile, TFolder, WorkspaceLeaf } from 'obsidian';
import { ASSETS, META, TEMPLATE } from './import-paper';
import { isMetaNote, REF_DIRECTORY } from './metadata/note';

const viewType = 'papedian-paper-files';

function assetFolder(path: string) {
	const [root, name, child] = path.split('/');
	if (root === ASSETS && name && child && root + '/' + name !== TEMPLATE) return root + '/' + name;
	return undefined;
}

function linkedFiles(app: App, note: TFile) {
	const paths = Object.keys(app.metadataCache.resolvedLinks[note.path] ?? {});
	return paths.map(path => app.vault.getAbstractFileByPath(path))
		.filter((file): file is TFile => file instanceof TFile && file !== note);
}

function matchingFolder(note: TFile) {
	return ASSETS + '/' + note.basename.replace(/^\(meta\)/, '');
}

export function paperOwners(app: App, current: TFile) {
	const isNote: boolean = isMetaNote(current);
	if (isNote) return [current];
	const folder = assetFolder(current.path);
	if (!folder && !current.path.startsWith(ASSETS + '/')) return [];
	const direct: TFile[] = [];
	const siblings: TFile[] = [];
	const byName: TFile[] = [];
	for (const [path, destinations] of Object.entries(app.metadataCache.resolvedLinks)) {
		if (!path.startsWith(META + '/') && !path.startsWith(REF_DIRECTORY + '/(meta)')) continue;
		const note = app.vault.getAbstractFileByPath(path);
		if (!(note instanceof TFile) || !isMetaNote(note)) continue;
		if (destinations[current.path]) direct.push(note);
		else if (folder && Object.keys(destinations).some(dest => assetFolder(dest) === folder)) siblings.push(note);
	}
	if (direct.length) return direct;
	if (siblings.length) return siblings;
	if (folder) {
		const name = folder.slice(ASSETS.length + 1);
		const note = app.vault.getAbstractFileByPath(META + '/(meta)' + name + '.md');
		if (note instanceof TFile && !linkedFiles(app, note).some(file => assetFolder(file.path))) byName.push(note);
	}
	return byName;
}

export function relatedFiles(app: App, note: TFile, current: TFile) {
	const linked = linkedFiles(app, note);
	const papers = linked.filter(file => file.path.startsWith(META + '/') && isMetaNote(file));
	const assets = new Set(linked.filter(file => file.path.startsWith(ASSETS + '/')));
	const folders = new Set([...assets].map(file => assetFolder(file.path)).filter(Boolean));
	const expected = matchingFolder(note);
	const currentFolder = assetFolder(current.path);
	const primary = currentFolder ?? (!folders.size || folders.has(expected) ? expected :
		folders.size === 1 ? [...folders][0] : undefined);
	function collect(folder: TFolder) {
		for (const child of folder.children) {
			if (child instanceof TFile) assets.add(child);
			else if (child instanceof TFolder) collect(child);
		}
	}
	if (primary && primary !== TEMPLATE) {
		const folder = app.vault.getAbstractFileByPath(primary);
		if (folder instanceof TFolder) collect(folder);
	}
	const sorted = (a: TFile, b: TFile) => a.path.localeCompare(b.path, 'ja', { numeric: true });
	return { papers: papers.sort(sorted), assets: [...assets].sort(sorted) };
}

class PaperSidebar extends ItemView {
	constructor(leaf: WorkspaceLeaf) { super(leaf); }
	getViewType() { return viewType; }
	getDisplayText() { return '論文の関連ファイル'; }
	getIcon() { return 'files'; }

	protected onOpen(): Promise<void> {
		const refresh = () => this.draw(this.app.workspace.getActiveFile());
		const schedule = debounce(refresh, 180, true);
		this.register(() => schedule.cancel());
		this.registerEvent(this.app.workspace.on('file-open', file => this.draw(file)));
		this.registerEvent(this.app.metadataCache.on('resolved', () => schedule()));
		this.registerEvent(this.app.vault.on('create', () => schedule()));
		this.registerEvent(this.app.vault.on('rename', () => schedule()));
		this.registerEvent(this.app.vault.on('delete', () => schedule()));
		refresh();
		return Promise.resolve();
	}

	private draw(current: TFile | null) {
		const el = this.contentEl;
		el.empty();
		const owners = current ? paperOwners(this.app, current) : [];
		if (!current || !owners.length) {
			el.setText(current?.path.startsWith(ASSETS + '/') ? '対応するメタノートが見つかりません。' :
				'メタノート、原本、翻訳、補足資料を開くと関連ファイルが表示されます。');
			return;
		}
		const section = (label: string, files: TFile[]) => {
			if (!files.length) return;
			el.createEl('h5', { text: label + '（' + files.length + '）' });
			const names = new Set<string>();
			const duplicates = new Set<string>();
			for (const file of files) {
				if (names.has(file.name)) duplicates.add(file.name);
				names.add(file.name);
			}
			for (const file of files) {
				const button = el.createEl('button', { cls: 'papedian-related-file',
					text: duplicates.has(file.name) ? file.path : file.name, attr: { title: file.path } });
				if (file === current) button.setAttribute('aria-current', 'page');
				button.onclick = event => {
					void this.app.workspace.getLeaf(event.ctrlKey || event.metaKey).openFile(file)
						.catch(error => new Notice(String(error)));
				};
			}
		};
		section('メタノート', owners);
		const note = owners[0];
		if (!note || owners.length > 1) {
			el.createEl('p', { text: '論文を選ぶと関連ファイルが表示されます。' });
			return;
		}
		const { assets, papers } = relatedFiles(this.app, note, current);
		const translation = (file: TFile) => file.name.startsWith('(translate)') && file.extension === 'md';
		const pdf = (file: TFile) => file.extension.toLowerCase() === 'pdf';
		section('PDF', assets.filter(pdf));
		section('翻訳', assets.filter(translation));
		section('その他の資料', assets.filter(file => !pdf(file) && !translation(file)));
		section('リンク先の論文', papers);
	}
}

export function registerPaperSidebar(plugin: Papedian) {
	plugin.registerView(viewType, leaf => new PaperSidebar(leaf));
	const { workspace } = plugin.app;
	plugin.addMenuCommand({
		id: 'show-paper-files',
		name: '【関連ファイルの表示】この論文の資料とリンク先を左に開く',
		callback: async () => {
			try {
				let leaf = workspace.getLeavesOfType(viewType)[0];
				if (!leaf) {
					leaf = workspace.getLeftLeaf(false) ?? undefined;
					if (!leaf) throw new Error('左サイドバーを開けませんでした。');
					await leaf.setViewState({ type: viewType, active: true });
				}
				if (requireApiVersion('1.7.2')) await workspace.revealLeaf(leaf);
				else { workspace.leftSplit.expand(); workspace.setActiveLeaf(leaf); }
			} catch (error) { new Notice(String(error)); }
		},
	});
}

import type Papedian from './main';
import { debounce, ItemView, Notice, requireApiVersion, Setting, TFile, View, WorkspaceLeaf } from 'obsidian';
import { readingState } from './graph/status-colors';
import { graphPapers } from './graph/year-colors';
import { PagedList } from './paged-list';

const viewType = 'papedian-reading-list';
const labels = { unread: '未読', reading: '読書中', read: '既読', unowned: '未所蔵' };
type State = keyof typeof labels;
interface Entry { file: TFile; title: string; state: State }

class ReadingList extends ItemView {
	constructor(leaf: WorkspaceLeaf) { super(leaf); }
	getViewType() { return viewType; }
	getDisplayText() { return '論文一覧'; }
	getIcon() { return 'book-open'; }

	protected onOpen(): Promise<void> {
		const listSetting = new Setting(this.contentEl).setName('読書状態');
		const count = this.contentEl.createEl('p');
		let state: State = 'unread';
		let entries: Entry[] = [];
		const list = new PagedList(this.contentEl, 40, (parent, entry: Entry) => {
			const button = parent.createEl('button', { text: entry.title, cls: 'papedian-paper-result', attr: { title: entry.file.path } });
			button.onclick = () => {
				void this.app.workspace.getLeaf(false).openFile(entry.file).catch(error => new Notice(String(error)));
			};
		});
		const display = (reset: boolean) => {
			const filtered = entries.filter(entry => entry.state === state);
			count.setText(`${labels[state]}（${filtered.length} 件）`);
			list.set(filtered, reset);
		};
		listSetting.addDropdown(select => {
			for (const [key, label] of Object.entries(labels)) select.addOption(key, label);
			select.setValue(state).onChange(key => { state = key as State; display(true); });
		});
		const collator = new Intl.Collator('ja');
		const refresh = () => {
			entries = graphPapers(this.app).map(file => {
				const props = this.app.metadataCache.getFileCache(file)?.frontmatter;
				const title = typeof props?.title === 'string' && props.title.trim() || file.basename;
				return { file, title, state: readingState(file, props?.status) };
			}).sort((a,b) => collator.compare(a.title, b.title));
			display(false);
		};
		const schedule = debounce(refresh, 200, true);
		this.register(() => schedule.cancel());
		this.registerEvent(this.app.metadataCache.on('changed', () => schedule()));
		this.registerEvent(this.app.vault.on('rename', () => schedule()));
		this.registerEvent(this.app.vault.on('delete', () => schedule()));
		refresh();
		return Promise.resolve();
	}
}

export function registerReadingList(plugin: Papedian) {
	plugin.registerView(viewType, leaf => new ReadingList(leaf));
	const { workspace } = plugin.app;
	let active = true;
	let opening = false;
	let ready = false;
	let failed = false;
	const enabled = () => plugin.settings.keepReadingListOpen === true;
	const current = () => workspace.getLeavesOfType(viewType)[0];

	async function open() {
		if (!active || opening) return;
		opening = true;
		failed = false;
		try {
			let leaf = current();
			if (!leaf) {
				leaf = workspace.getRightLeaf(false) ?? undefined;
				if (!leaf) throw new Error('右サイドバーを開けませんでした。');
				await leaf.setViewState({ type: viewType, active: false });
			}
			if (!active) return;
			if (!enabled()) {
				if (current() === leaf) leaf.detach();
				return;
			}
			const previous = workspace.getActiveViewOfType(View)?.leaf;
			if (requireApiVersion('1.7.2')) await workspace.revealLeaf(leaf);
			else {
				workspace.rightSplit.expand();
				workspace.setActiveLeaf(leaf, { focus: false });
			}
			if (active && previous && previous !== leaf && previous.getRoot() !== workspace.rightSplit &&
				workspace.getActiveViewOfType(View)?.leaf === leaf) {
				workspace.setActiveLeaf(previous, { focus: false });
			}
		} catch (error) {
			failed = true;
			if (active) new Notice(String(error));
		} finally { opening = false; }
	}

	plugin.register(() => { active = false; });
	workspace.onLayoutReady(() => {
		if (!active) return;
		ready = true;
		// Wait for moves between tab groups to finish before replacing a closed tab.
		const restore = debounce(() => {
			if (active && enabled() && !failed && !current()) void open();
		}, 250, true);
		plugin.register(() => restore.cancel());
		plugin.registerEvent(workspace.on('layout-change', () => {
			if (enabled() && !opening && !failed) restore();
		}));
		if (enabled()) void open();
	});

	return () => {
		if (!ready || !active) return;
		if (enabled()) void open();
		else current()?.detach();
	};
}

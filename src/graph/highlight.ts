import { App, FuzzySuggestModal, Notice, TFile } from 'obsidian';
import type Papedian from '../main';
import { graphOptions, GraphView, YearGroup } from './year-colors';

export interface Highlight {
	path?: string;
	overlay?: boolean;
	group: YearGroup;
	original: Record<string, unknown>;
	applied: Record<string, unknown>;
}

export function withoutHighlight(options: Record<string, unknown>, highlight?: Highlight) {
	if (!highlight) return options;
	const { group, original, applied } = highlight;
	const result: Record<string, unknown> = { ...options };
	if (!highlight.overlay && Array.isArray(options.colorGroups)) {
		const groups = options.colorGroups as YearGroup[];
		const index = groups.findIndex(item => item.query === group.query &&
			item.color.rgb === group.color.rgb && item.color.a === group.color.a);
		if (index < 0) return options;
		result.colorGroups = groups.filter((_, i) => i !== index);
	}
	for (const key of Object.keys(applied)) {
		if (result[key] === applied[key]) result[key] = original[key];
	}
	return result;
}

export function highlightFile(options: Record<string, unknown>, file: TFile, overlay = false) {
	const escaped = file.path.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
	const query = 'path:/^' + escaped + '$/';
	const group = { query, color: { a: 1, rgb: 0xff1493 } };
	const original: Record<string, unknown> = {};
	const applied: Record<string, unknown> = {};
	function change(key: string, value: unknown) {
		original[key] = options[key];
		applied[key] = value;
	}
	if (typeof options.search === 'string' && options.search.trim()) change('search', '(' + options.search + ') OR ' + query);
	if (options.showOrphans === false) change('showOrphans', true);
	if (file.extension !== 'md' && options.showAttachments === false) change('showAttachments', true);
	const groups = (options.colorGroups ?? []) as YearGroup[];
	return { highlight: { path: file.path, overlay, group, original, applied },
		options: overlay ? applied : { ...applied, colorGroups: [group, ...groups] } };
}

// Searches are local to one graph and never need to open or focus a leaf to expire.
export class GraphSearch {
	private sequence = 0;
	private disposed = false;
	private current?: { view: GraphView; highlight: Highlight; timer: number };

	constructor(private plugin: Papedian) {
		plugin.register(() => {
			this.disposed = true;
			this.stop();
		});
	}

	get view() { return this.current?.view; }
	get highlight() { return this.current?.highlight; }

	private stop() {
		const session = this.current;
		if (!session) return;
		this.current = undefined;
		window.clearTimeout(session.timer);
		try {
			const { view, highlight } = session;
			const engine = view.dataEngine;
			if (engine && Object.keys(highlight.applied).length) {
				const options = engine.getOptions();
				const base = withoutHighlight(options, highlight);
				if (Object.keys(highlight.applied).some(key => options[key] !== base[key])) {
					engine.setOptions(base);
					view.onOptionsChange?.();
				}
			}
		} catch (error) { new Notice('検索前の表示に戻せませんでした。' + String(error)); }
		if (!this.plugin.settings.showClusters) this.plugin.refreshClusters?.();
	}

	async show(file: TFile) {
		if (this.disposed) return;
		const request = ++this.sequence;
		this.stop();
		try {
			const graph = await graphOptions(this.plugin.app);
			if (this.disposed || request !== this.sequence) return;
			const settings = this.plugin.settings;
			const base = withoutHighlight(graph.current, settings.graphHighlight);
			const { highlight, options } = highlightFile(base, file, true);
			if (settings.graphHighlight || Object.keys(options).length) graph.apply({ ...base, ...options });
			if (settings.graphHighlight) {
				delete settings.graphHighlight;
				void this.plugin.saveSettings().catch(error => new Notice(String(error)));
			}
			const timer = window.setTimeout(() => {
				if (this.current?.highlight === highlight) this.stop();
			}, 30_000);
			this.current = { view: graph.view, highlight, timer };
			if (!settings.showClusters) this.plugin.refreshClusters?.();
			new Notice('対象に30秒間、波紋を表示します。画面外ならグラフを縮小してください。');
		} catch (error) { if (!this.disposed && request === this.sequence) new Notice(String(error)); }
	}
}

export class HighlightPicker extends FuzzySuggestModal<TFile> {
	constructor(app: App, private plugin: Papedian) {
		super(app);
		this.setPlaceholder('ファイル名またはパスを検索');
	}
	getItems() { return this.app.vault.getFiles(); }
	getItemText(file: TFile) { return file.path; }
	onChooseItem(file: TFile) { void this.plugin.graphSearch.show(file); }
}

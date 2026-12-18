import { App, FuzzySuggestModal, Notice, TFile } from 'obsidian';
import type Papedian from '../main';
import { graphOptions, YearGroup } from './year-colors';

export interface Highlight {
	group: YearGroup;
	original: Record<string, unknown>;
	applied: Record<string, unknown>;
}

export function withoutHighlight(options: Record<string, unknown>, highlight?: Highlight) {
	if (!highlight || !Array.isArray(options.colorGroups)) return options;
	const groups = (options.colorGroups as YearGroup[]).slice();
	const { group, original, applied } = highlight;
	const index = groups.findIndex(item => item.query === group.query &&
		item.color.rgb === group.color.rgb && item.color.a === group.color.a);
	if (index < 0) return options;
	groups.splice(index, 1);
	const result: Record<string, unknown> = { ...options, colorGroups: groups };
	for (const key of Object.keys(applied)) {
		if (result[key] === applied[key]) result[key] = original[key];
	}
	return result;
}

export function highlightFile(options: Record<string, unknown>, file: TFile) {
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
	const groups = options.colorGroups as YearGroup[];
	return { highlight: { group, original, applied }, options: { ...applied, colorGroups: [group, ...groups] } };
}

export class HighlightPicker extends FuzzySuggestModal<TFile> {
	constructor(app: App, private plugin: Papedian) {
		super(app);
		this.setPlaceholder('ファイル名またはパスを検索');
	}
	getItems() { return this.app.vault.getFiles(); }
	getItemText(file: TFile) { return file.path; }
	onChooseItem(file: TFile) { void this.highlight(file); }

	private async highlight(file: TFile) {
		try {
			const graph = await graphOptions(this.app);
			const settings = this.plugin.settings;
			const base = withoutHighlight(graph.current, settings.graphHighlight);
			const next = highlightFile(base, file);
			graph.apply({ ...base, ...next.options });
			settings.graphHighlight = next.highlight;
			await this.plugin.saveSettings();
			new Notice('ピンクで強調しました。解除は「【グラフの検索】ハイライトを解除する」から行えます。');
		} catch (error) { new Notice(String(error)); }
	}
}

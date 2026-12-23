import { Modal, Notice, Setting, View } from 'obsidian';
import type Papedian from '../main';
import { graphOptions, GraphView, YearGroup, YearRange } from './year-colors';
import { sharedOptions } from './options';
import { HighlightPicker, withoutHighlight } from './highlight';
import { sharedControls } from './shared';

export interface GraphSnapshot {
	name?: string;
	time: number;
	options: Record<string, unknown>;
	generated: YearGroup[];
	range?: YearRange;
	clusters?: import('./topics').ClusterConfig;
	showClusters?: boolean;
}

export function remember(history: GraphSnapshot[], entry: GraphSnapshot) {
	const last = history[0];
	if (last && JSON.stringify(last.options) === JSON.stringify(entry.options) &&
		JSON.stringify(last.generated) === JSON.stringify(entry.generated) && last.showClusters === entry.showClusters &&
		JSON.stringify(last.clusters) === JSON.stringify(entry.clusters) && JSON.stringify(last.range) === JSON.stringify(entry.range)) return false;
	history.unshift(entry);
	history.splice(30);
	return true;
}

function snapshot(plugin: Papedian, current: Record<string, unknown>, view?: GraphView): GraphSnapshot {
	const settings = plugin.settings;
	const temporary = view && plugin.graphSearch?.view === view ? plugin.graphSearch.highlight : settings.graphHighlight;
	const options = sharedOptions(withoutHighlight(current, temporary));
	return { time: Date.now(), options, clusters: plugin.clusters, showClusters: !!settings.showClusters, generated: (settings.yearGroups ?? []).map(group => ({ query: group.query, color: { ...group.color } })), range: settings.yearRange };
}

function capture(plugin: Papedian, current: Record<string, unknown>, view?: GraphView) {
	const entry = snapshot(plugin, current, view);
	if (!remember(plugin.settings.graphHistory ??= [], entry)) return;
	if (plugin.graphFiles) void plugin.graphFiles.save('history', entry).catch(error => {
		const history = plugin.settings.graphHistory;
		const i = history?.indexOf(entry) ?? -1;
		if (i >= 0) history?.splice(i, 1);
		new Notice(String(error));
	});
	else void plugin.saveSettings().catch(error => new Notice(String(error)));
}

export function beforeGraphChange(plugin: Papedian, current: Record<string, unknown>, view?: GraphView) {
	capture(plugin, current, view);
	const base = withoutHighlight(current, plugin.settings.graphHighlight);
	delete plugin.settings.graphHighlight;
	return base;
}

export function restoreClusters(plugin: Papedian, entry: GraphSnapshot) {
	if (!entry.clusters) return;
	plugin.clusters = entry.clusters;
	plugin.settings.clusterOverride = entry.clusters;
	plugin.settings.showClusters = entry.showClusters;
	plugin.refreshClusters?.();
}

class GraphLibrary extends Modal {
	private closed = false;
	constructor(private plugin: Papedian) { super(plugin.app); }

	async onOpen() {
		this.titleEl.setText('グラフ設定の保存・履歴表示');
		try {
			const graph = await graphOptions(this.app);
			const entry = snapshot(this.plugin, graph.current, graph.view);
			const files = this.plugin.graphFiles;
			const presets = files ? await files.read('presets') : this.plugin.settings.graphPresets ??= [];
			const history = files ? await files.read('history') : this.plugin.settings.graphHistory ?? [];
			if (this.closed) return;
			let name = '';
			new Setting(this.contentEl).setName('現在の設定を保存')
				.addText(t => t.setPlaceholder('設定名').onChange(value => { name = value.trim(); }))
				.addButton(b => b.setButtonText('保存').setCta().onClick(async () => {
					if (!name) { new Notice('設定名を入力してください。'); return; }
					const preset = { ...entry, name, time: Date.now() };
					try {
						if (files) await files.save('presets', preset);
						else { presets.unshift(preset); await this.plugin.saveSettings(); }
						this.close();
						new Notice('設定を保存しました。');
					} catch (error) { new Notice(String(error)); }
				}));
			if (files) sharedControls(this.contentEl, files, entry, preset => this.restore(preset));
			this.list('保存した設定（新しい順）', presets, true);
			this.list('自動保存履歴', history, false);
		} catch (error) { this.contentEl.setText(String(error)); }
	}

	private async restore(entry: GraphSnapshot) {
		if (this.closed) return;
		const graph = await graphOptions(this.app);
		if (this.closed) return;
		const restored = sharedOptions(entry.options);
		beforeGraphChange(this.plugin, graph.current, graph.view);
		graph.apply(restored);
		this.plugin.settings.yearGroups = entry.generated;
		this.plugin.settings.yearRange = entry.range;
		restoreClusters(this.plugin, entry);
		await this.plugin.saveSettings();
		this.close();
	}

	private list(title: string, entries: GraphSnapshot[], named: boolean) {
		if (!entries.length) return;
		this.contentEl.createEl('h4', { text: title });
		for (const entry of entries) {
			const options = entry.options;
			const count = Array.isArray(options.colorGroups) ? options.colorGroups.length : 0;
			const date = new Date(entry.time).toLocaleString();
			const search = typeof options.search === 'string' && options.search || '全体';
			const row = new Setting(this.contentEl).setName(entry.name ?? date)
				.setDesc((named ? date + ' · ' : '') + search + ' · 色グループ ' + count + ' 件')
				.addButton(b => b.setButtonText('呼び出す').onClick(async () => {
					try {
						await this.restore(entry);
					} catch (error) { new Notice(String(error)); }
				}));
			if (named) row.addButton(b => b.setButtonText('削除').onClick(async () => {
				const index = entries.indexOf(entry);
				if (index < 0) return;
				entries.splice(index, 1);
				try {
					if (this.plugin.graphFiles) await this.plugin.graphFiles.remove(entry);
					else await this.plugin.saveSettings();
					row.settingEl.remove();
				}
				catch (error) { entries.splice(index, 0, entry); new Notice(String(error)); }
			}));
		}
	}
	onClose() { this.closed = true; this.contentEl.empty(); }
}

export function registerGraphLibrary(plugin: Papedian, show: (modal: Modal) => void) {
	plugin.addMenuCommand({ id: 'graph-settings-history', name: '【グラフ設定の管理】グラフ設定の保存・履歴表示',
		callback: () => show(new GraphLibrary(plugin)) });
	plugin.addMenuCommand({ id: 'highlight-graph-file', name: '【グラフの検索】グラフ内でファイルを検索',
		callback: () => show(new HighlightPicker(plugin.app, plugin)) });
	// Observe the active native view without opening a graph or writing graph.json.
	let previous = '';

	plugin.registerInterval(window.setInterval(() => {
		const view = plugin.app.workspace.getActiveViewOfType(View);
		if (view?.getViewType() !== 'graph') return;
		const engine = (view as GraphView).dataEngine;
		if (typeof engine?.getOptions !== 'function') return;
		try {
			const current = engine.getOptions();
			// Remove a persistent highlight left by a previous version once the graph is ready.
			if (plugin.settings.graphHighlight && !plugin.graphSearch?.highlight && typeof engine.setOptions === 'function') {
				engine.setOptions(withoutHighlight(current, plugin.settings.graphHighlight));
				(view as GraphView).onOptionsChange?.();
				delete plugin.settings.graphHighlight;
				void plugin.saveSettings().catch(error => new Notice(String(error)));
				return;
			}
			const entry = snapshot(plugin, current, view as GraphView);
			const signature = JSON.stringify([entry.options, entry.generated, entry.clusters, entry.showClusters, entry.range]);
			if (signature !== previous) { previous = signature; return; }
			capture(plugin, current, view as GraphView);
		} catch { /* A newly opened graph may still be initializing. */ }
	}, 1000));
}

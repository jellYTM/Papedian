import { Notice, requireApiVersion, TFile } from 'obsidian';
import type Papedian from '../main';
import { parsePreset } from './options';
export { sharedOptions } from './options';
import { graphOptions } from './year-colors';

const path = 'papedian-graph.json';
export function registerSharedGraph(plugin: Papedian, beforeChange: (options: Record<string, unknown>) => void, snapshot: (options: Record<string, unknown>) => Record<string, unknown>) {
	const { vault } = plugin.app;
	for (const save of [true, false]) plugin.addCommand({
		id: save ? 'save-shared-graph' : 'load-shared-graph',
		name: save ? '【グラフ設定の共有】現在の設定をファイルに書き出す' : '【グラフ設定の共有】ファイルから設定を読み込む',
		callback: async () => {
			try {
				const graph = await graphOptions(plugin.app);
				const file = vault.getAbstractFileByPath(path);
				if (save) {
					const data = JSON.stringify({ version: 1, options: snapshot(graph.current),
						generated: plugin.settings.yearGroups ?? [] }, null, 2) + '\n';
					if (file instanceof TFile) {
						if (requireApiVersion('1.1.0')) await vault.process(file, current => {
							parsePreset(current);
							return data;
						});
						else throw new Error('共有設定の更新には Obsidian 1.1.0 以降が必要です。');
					} else if (!file) await vault.create(path, data);
					else throw new Error('共有設定ファイルを更新できません。');
				} else {
					if (!(file instanceof TFile)) throw new Error(path + ' がありません。保存した端末から同期してください。');
					const preset = parsePreset(await vault.read(file));
					beforeChange(graph.current);
					graph.apply(preset.options);
					plugin.settings.yearGroups = preset.generated;
					await plugin.saveSettings();
				}
				new Notice(save ? path + ' に保存しました。' : '共有設定を標準グラフに反映しました。');
			} catch (error) { new Notice(String(error)); }
		},
	});
}

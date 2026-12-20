import { Notice } from 'obsidian';
import type Papedian from '../main';
import type { GraphSnapshot } from './history';
export { sharedOptions } from './options';
import { graphOptions } from './year-colors';

export function registerSharedGraph(plugin: Papedian, beforeChange: (options: Record<string, unknown>) => void,
	snapshot: (options: Record<string, unknown>) => GraphSnapshot, restore: (entry: GraphSnapshot) => void) {
	for (const save of [true, false]) plugin.addMenuCommand({
		id: save ? 'save-shared-graph' : 'load-shared-graph',
		name: save ? '【グラフ設定の共有】現在の設定をファイルに書き出す' : '【グラフ設定の共有】ファイルから設定を読み込む',
		callback: async () => {
			try {
				const files = plugin.graphFiles;
				if (!files) throw new Error('グラフ設定の保存先を確認してください。');
				const graph = await graphOptions(plugin.app);
				if (save) await files.save('shared', snapshot(graph.current));
				else {
					const [preset] = await files.read('shared');
					if (!preset) throw new Error('共有設定がありません。保存した端末から同期してください。');
					beforeChange(graph.current);
					graph.apply(preset.options);
					plugin.settings.yearGroups = preset.generated;
					plugin.settings.yearRange = preset.range;
					restore(preset);
					await plugin.saveSettings();
				}
				new Notice(save ? '共有設定を新しいファイルに保存しました。' : '最新の共有設定を反映しました。');
			} catch (error) { new Notice(String(error)); }
		},
	});
}

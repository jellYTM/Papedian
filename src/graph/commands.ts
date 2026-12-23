import type { Modal } from 'obsidian';
import type Papedian from '../main';
import { registerClusters } from './clusters';
import { AuthorColorModal } from './author-colors';
import { StatusColorModal } from './status-colors';
import { graphOptions, setGroups, YearGroup, YearRange } from './year-colors';
import { beforeGraphChange, registerGraphLibrary } from './history';
import { YearColorModal } from './year-modal';

// Each colouring replaces the groups Papedian generated last time and keeps
// the groups the user added in the graph view.
export function registerGraphCommands(plugin: Papedian, show: (modal: Modal) => void) {
	const { app } = plugin;
	registerGraphLibrary(plugin, show);
	registerClusters(plugin);
	let applying = false;
	const apply = async (groups: YearGroup[], range?: YearRange) => {
		if (applying) throw new Error('色分けを適用中です。');
		applying = true;
		try {
			const graph = await graphOptions(app);
			const base = beforeGraphChange(plugin, graph.current, graph.view);
			plugin.settings.yearGroups = setGroups({ current: base, apply: options => graph.apply({ ...base, ...options }) },
				plugin.settings.yearGroups ?? [], groups);
			if (range) plugin.settings.yearRange = range;
			await plugin.saveSettings();
		} finally { applying = false; }
	};
	plugin.addMenuCommand({
		id: 'color-graph-by-author',
		name: '【グラフの色分け】著者ごとに色を指定',
		callback: () => plugin.work.open('author-colors', '著者の色分け', () => new AuthorColorModal(app, apply)),
	});
	plugin.addMenuCommand({
		id: 'color-graph-by-year',
		name: '【グラフの色分け】出版年をグラデーションで表示',
		callback: () => plugin.work.open('year-modal', '出版年の色分け', () => new YearColorModal(app, plugin.settings.yearRange, (groups, range) => apply(groups, range))),
	});
	plugin.addMenuCommand({
		id: 'color-graph-by-status',
		name: '【グラフの色分け】所蔵状況と既読・未読を区別',
		callback: () => plugin.work.open('status-colors', '所蔵状況の色分け', () => new StatusColorModal(app, apply)),
	});
}

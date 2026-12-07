import type { Modal } from 'obsidian';
import type Papedian from '../main';
import { AuthorColorModal } from './author-colors';
import { StatusColorModal } from './status-colors';
import { applyGroups, YearGroup } from './year-colors';
import { YearColorModal } from './year-modal';

// Each colouring replaces the groups Papedian generated last time and keeps
// the groups the user added in the graph view.
export function registerGraphCommands(plugin: Papedian, show: (modal: Modal) => void) {
	const { app } = plugin;
	let applying = false;
	const apply = async (groups: YearGroup[]) => {
		if (applying) throw new Error('色分けを適用中です。');
		applying = true;
		try {
			plugin.settings.yearGroups = await applyGroups(app, plugin.settings.yearGroups ?? [], groups);
			await plugin.saveSettings();
		} finally { applying = false; }
	};
	plugin.addCommand({
		id: 'color-graph-by-author',
		name: '標準グラフを著者で色分け',
		callback: () => show(new AuthorColorModal(app, apply)),
	});
	plugin.addCommand({
		id: 'color-graph-by-year',
		name: '標準グラフを出版年で色分け',
		callback: () => show(new YearColorModal(app, plugin.settings.yearRange, async (groups, range) => {
			plugin.settings.yearRange = range;
			await apply(groups);
		})),
	});
	plugin.addCommand({
		id: 'color-graph-by-status',
		name: '標準グラフを所蔵・既読で色分け',
		callback: () => show(new StatusColorModal(app, apply)),
	});
}

import { App, Modal, Notice, Setting } from 'obsidian';
import { isReferenceNote } from '../references/library';
import { graphPapers, YearGroup } from './year-colors';

// "read", "read (2nd …)" and "read(3rd …)" count as read; "reading" does not.
export const READ_STATUS = /^read(?!ing)/;
const READ_QUERY = 'path:"01_meta/" [status:/^read(?!ing)/]';

type Kind = 'read' | 'owned' | 'unowned';
const kinds: { kind: Kind; name: string; desc: string; color: string; on: boolean }[] = [
	{ kind: 'read', name: '読んだ論文', desc: '01_meta/ のうち status が read で始まるもの（reading は除く）', color: '#009e73', on: true },
	{ kind: 'owned', name: '持っている論文', desc: '01_meta/ のメタノート。読んだ論文の色を付けない場合はそれも含む', color: '#0072b2', on: true },
	{ kind: 'unowned', name: '持っていない文献', desc: '99_refs/ の引用先ノートと未所蔵ノート', color: '#999999', on: false },
];

export function paperKinds(app: App) {
	const counts: Record<Kind, number> = { read: 0, owned: 0, unowned: 0 };
	for (const file of graphPapers(app)) {
		if (isReferenceNote(file)) { counts.unowned++; continue; }
		const status: unknown = app.metadataCache.getFileCache(file)?.frontmatter?.status;
		if (typeof status === 'string' && READ_STATUS.test(status.trim())) counts.read++;
		else counts.owned++;
	}
	return counts;
}

/** Groups in priority order: the graph colours a node with the first match. */
export function statusGroups(colors: Partial<Record<Kind, number>>): YearGroup[] {
	const queries: Record<Kind, string> = { read: READ_QUERY, owned: 'path:"01_meta/"', unowned: 'path:"99_refs/"' };
	return (['read', 'owned', 'unowned'] as const).flatMap(kind => {
		const rgb = colors[kind];
		return rgb === undefined ? [] : [{ query: queries[kind], color: { a: 1, rgb } }];
	});
}

export class StatusColorModal extends Modal {
	constructor(app: App, private apply: (groups: YearGroup[]) => Promise<void>) { super(app); }

	onOpen() {
		this.titleEl.setText('標準グラフを所蔵・既読で色分け');
		const counts = paperKinds(this.app);
		const colors: Partial<Record<Kind, number>> = {};
		for (const { kind, name, desc, color, on } of kinds) {
			const setting = new Setting(this.contentEl).setName(`${name}（${counts[kind]} 件）`).setDesc(desc);
			const picker = setting.controlEl.createEl('input', { type: 'color', attr: { 'aria-label': name + ' の色' } });
			picker.value = color;
			picker.disabled = !on;
			if (on) colors[kind] = parseInt(color.slice(1), 16);
			picker.addEventListener('input', () => { colors[kind] = parseInt(picker.value.slice(1), 16); });
			setting.addToggle(t => t.setValue(on).onChange(value => {
				picker.disabled = !value;
				if (value) colors[kind] = parseInt(picker.value.slice(1), 16);
				else delete colors[kind];
			}));
		}
		new Setting(this.contentEl).addButton(b => b.setButtonText('グラフに反映').setCta().onClick(async () => {
			const groups = statusGroups(colors);
			if (!groups.length) { new Notice('色を付ける種類を1つ以上選んでください。'); return; }
			b.buttonEl.disabled = true;
			try { await this.apply(groups); this.close(); }
			catch (error) { new Notice(String(error)); b.buttonEl.disabled = false; }
		}));
	}

	onClose() { this.contentEl.empty(); }
}

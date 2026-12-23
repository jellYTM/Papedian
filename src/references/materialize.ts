import { App, Modal, Notice, requireApiVersion, Setting, TFile } from 'obsidian';
import { isMetaNote, REF_DIRECTORY } from '../metadata/note';
import { normalizeDoi } from '../metadata/doi';
import { Citation } from './citation';
import { ReferenceLibrary, stopNotice } from './library';
import { mapRefRows, moveRefLink, refKey, rekeyRefLine, referenceWrites, RefRow } from './ref-paths';
import { resolveReferences } from './unresolved';

function citation(row: RefRow, line: string): Citation {
	const text = row.label && row.label !== row.key ? row.label : refKey(row.key).replace(/^text:/, '');
	const ref: Citation = { number: '', text, doi: normalizeDoi(row.key) };
	const encoded = line.match(/<!-- papedian-bib (\S+) -->/)?.[1];
	if (encoded) {
		try {
			const data = JSON.parse(decodeURIComponent(encoded)) as Record<string, unknown>;
			if (typeof data.author === 'string') ref.author = data.author;
			if (typeof data.year === 'string') ref.year = data.year;
		} catch { /* A legacy row can have only a display label. */ }
	}
	return ref;
}

export interface PendingReferences { rows: number; refs: number; notes: number }

// Rows whose link target does not exist yet. A file the user created by
// clicking a legacy link counts as existing and is left alone.
export async function pendingReferences(app: App): Promise<PendingReferences> {
	const keys = new Set<string>();
	let rows = 0;
	let notes = 0;
	for (const file of app.vault.getMarkdownFiles().filter(isMetaNote)) {
		let found = false;
		mapRefRows(await app.vault.cachedRead(file), (line, row) => {
			if (!app.vault.getAbstractFileByPath(row.path + '.md')) {
				rows++;
				keys.add(row.key);
				found = true;
			}
			return line;
		});
		if (found) notes++;
	}
	return { rows, refs: keys.size, notes };
}

export async function materializeReferences(app: App, online: () => boolean, active: () => boolean,
	progress?: (done: number, total: number) => void) {
	if (!requireApiVersion('1.5.7')) throw new Error('Obsidian の更新が必要です。');
	if (referenceWrites.has(app)) throw new Error('別の参考文献を更新中です。');
	referenceWrites.add(app);
	try {
		await resolveReferences(app, active);
		const library = new ReferenceLibrary(app, online, active);
		await library.load();
		const plans: [TFile, Map<string, RefRow>][] = [];
		let total = 0;
		for (const file of app.vault.getMarkdownFiles().filter(isMetaNote)) {
			const rows = new Map<string, RefRow>();
			mapRefRows(await app.vault.cachedRead(file), (line, row) => { rows.set(line, row); return line; });
			if (rows.size) plans.push([file, rows]);
			total += rows.size;
		}
		let count = 0;
		let done = 0;
		for (const [file, rows] of plans) {
			const updates = new Map<string, string>();
			for (const [line, row] of rows) {
				if (!active()) return;
				progress?.(done++, total);
				if (row.path.startsWith('01_meta/') && app.vault.getAbstractFileByPath(row.path + '.md')) continue;
				const dest = await library.get(citation(row, line), refKey(row.key));
				const path = dest.path.slice(0, -3);
				const next = rekeyRefLine(row.path === path ? line : moveRefLink(line, row, path), row);
				if (next !== line) updates.set(line, next);
			}
			if (active() && updates.size) {
				if (requireApiVersion('1.5.7')) await app.vault.process(file, content => mapRefRows(content, line => {
					const next = updates.get(line);
					if (next) count++;
					return next ?? line;
				}));
			}
		}
		progress?.(total, total);
		return { count, failures: library.failures, stopped: library.stopped };
	} finally { referenceWrites.delete(app); }
}

export async function materializeWithProgress(app: App, online: () => boolean, active: () => boolean) {
	const message = '引用先を保存しています。';
	const notice = new Notice(message, 0);
	try {
		const result = await materializeReferences(app, online, active,
			(done, total) => notice.setMessage(`${message}（${done}/${total}）`));
		if (result) new Notice(`引用リンク ${result.count} 件を更新しました。` + (result.failures ? `DOI 照会失敗 ${result.failures} 件。` : ''));
		if (result?.stopped) new Notice(stopNotice(result.stopped), 0);
	} catch (error) {
		new Notice(String(error));
	} finally { notice.hide(); }
}

export class MaterializeModal extends Modal {
	constructor(app: App, private pending: PendingReferences, private online: boolean, private run: () => Promise<void>) {
		super(app);
	}

	onOpen() {
		const { rows, refs, notes } = this.pending;
		this.titleEl.setText('引用先を専用フォルダに保存');
		this.contentEl.createEl('p', {
			text: `${notes} 件のメタノートにある未作成リンク ${rows} 行を、${REF_DIRECTORY}/ の引用先ノート（最大 ${refs} 件）につなぎます。表示名と本文は変えません。`,
		});
		this.contentEl.createEl('p', {
			text: this.online ? '引用先の DOI を1件ずつ Crossref に照会します。件数が多いと時間がかかります。'
				: '引用文字列の書誌情報からノートを作ります。外部照会はしません。',
		});
		new Setting(this.contentEl)
			.addButton(b => b.setButtonText('キャンセル').onClick(() => this.close()))
			.addButton(b => b.setButtonText('保存').setCta().onClick(() => {
				this.close();
				void this.run();
			}));
	}

	onClose() { this.contentEl.empty(); }
}

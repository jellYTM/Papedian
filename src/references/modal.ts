import { App, FuzzySuggestModal, Modal, Notice, requireApiVersion, Setting, stringifyYaml, TFile } from 'obsidian';
import { lookupRecord } from '../metadata/crossref';
import { isMetaNote, readNoteProperties, storedDoi } from '../metadata/note';
import { Citation, citationKey, crossrefCitations, pastedCitations } from './citation';
import { addReferenceLines, ReferenceLine } from './section';
import { unresolvedLink } from './unresolved';
import { storageStem } from '../paper-files';

class NotePicker extends FuzzySuggestModal<TFile> {
	constructor(app: App, private source: TFile, private choose: (file: TFile) => void) { super(app); }
	getItems() { return this.app.vault.getMarkdownFiles().filter(file => file !== this.source && isMetaNote(file)); }
	getItemText(file: TFile) { return file.path; }
	onChooseItem(file: TFile) { this.choose(file); }
}

export class ReferenceModal extends Modal {
	private static saving = new WeakSet<App>();
	private refs = new Map<string, Citation>();
	private doi?: string;
	private closed = false;
	private pasted = '';
	private targets = new Map<string, TFile | 'create'>();

	constructor(app: App, private note: TFile, private enabled: () => boolean,
		private record?: { doi: string; references: unknown }) { super(app); }

	async onOpen() {
		this.titleEl.setText('参考文献を取り込む');
		try {
			this.doi = storedDoi(readNoteProperties(await this.app.vault.read(this.note)));
			if (this.closed) return;
			if (this.enabled() && this.doi) {
				this.contentEl.setText('Crossref に照会しています…');
				const record = this.record?.doi === this.doi ? this.record : await lookupRecord(this.doi);
				this.merge(crossrefCitations(record.references));
				this.render(this.refs.size ? '' : 'Crossref に取得できる参考文献がありません。');
			} else this.render('参考文献を貼り付けてください。自動取得には設定の有効化と引用元の DOI が必要です。');
		} catch (error) { this.render(String(error)); }
	}

	onClose() { this.closed = true; }

	private merge(refs: Citation[]) {
		for (const ref of refs) if (!this.refs.has(citationKey(ref))) this.refs.set(citationKey(ref), ref);
	}

	private render(hint: string) {
		if (this.closed) return;
		this.contentEl.empty();
		this.contentEl.createEl('p', { text: this.note.path });
		if (hint) this.contentEl.createEl('p', { text: hint });
		new Setting(this.contentEl).setName('参考文献を貼り付け').setDesc('1行1件。文献番号｜引用文字列｜DOI の形式にも対応します。')
			.addTextArea(input => input.setValue(this.pasted).onChange(value => { this.pasted = value; }));
		new Setting(this.contentEl).addButton(button => button.setButtonText('候補に追加').onClick(() => {
			this.merge(pastedCitations(this.pasted));
			this.pasted = '';
			this.render('');
		}));
		if (!this.refs.size) return;
		const list = this.contentEl.createEl('ol');
		for (const [key, ref] of this.refs) {
			const row = list.createEl('li', { text: ref.text });
			const target = this.targets.get(key);
			new Setting(row).setName(target instanceof TFile ? target.basename : target === 'create' ? '未所蔵として登録' : '自動照合（未登録ならリンクのみ）')
				.addButton(b => b.setButtonText('既存ノートを選ぶ').onClick(() =>
					new NotePicker(this.app, this.note, file => { this.targets.set(key, file); this.render(''); }).open()))
				.addButton(b => b.setButtonText('未所蔵にする').onClick(() => { this.targets.set(key, 'create'); this.render(''); }));
		}
		new Setting(this.contentEl).addButton(button => button.setButtonText(`${this.refs.size} 件を反映`).setCta().onClick(async () => {
			if (ReferenceModal.saving.has(this.app)) {
				new Notice('別の参考文献を保存中です。完了後に再試行してください。');
				return;
			}
			ReferenceModal.saving.add(this.app);
			this.contentEl.setText('参考文献を保存しています…');
			try {
				await this.save();
				new Notice('参考文献を反映しました。');
				this.close();
			} catch (error) { this.render(String(error)); }
			finally { ReferenceModal.saving.delete(this.app); }
		}));
	}

	private async save() {
		const { vault, fileManager } = this.app;
		if (!requireApiVersion('1.5.7')) throw new Error('Obsidian の更新が必要です。');
		const check = (content: string) => {
			if (!isMetaNote(this.note) || vault.getAbstractFileByPath(this.note.path) !== this.note ||
				storedDoi(readNoteProperties(content)) !== this.doi) throw new Error('引用元を確認して開き直してください。');
		};
		check(await vault.read(this.note));
		const known = new Map<string, TFile[]>();
		for (const file of vault.getMarkdownFiles().filter(isMetaNote)) {
			const props = this.app.metadataCache.getFileCache(file)?.frontmatter ?? readNoteProperties(await vault.cachedRead(file));
			let doi: string | undefined;
			try { doi = storedDoi(props); } catch { continue; }
			const key = doi ?? (typeof props.citation === 'string' ? citationKey({ number: '', text: props.citation }) : undefined);
			if (key) known.set(key, [...(known.get(key) ?? []), file]);
		}
		const rows: ReferenceLine[] = [];
		for (const ref of this.refs.values()) {
			if (ref.doi && ref.doi === this.doi) continue;
			let link: string | undefined;
			const key = citationKey(ref);
			const choice = this.targets.get(key);
			if (choice instanceof TFile) {
				if (vault.getAbstractFileByPath(choice.path) !== choice) throw new Error('選択したノートを確認してください。');
				link = fileManager.generateMarkdownLink(choice, this.note.path);
			} else if (choice === 'create' || known.has(key)) {
				const matches = known.get(key) ?? [];
				let file = matches[0];
				if (!file) {
					const safe = storageStem(ref.title || ref.text || ref.doi || '', vault.adapter);
					const base = '01_meta/(meta)' + safe;
					let path = base + '.md';
					let n = 2;
					while (vault.getAbstractFileByPath(path)) path = base + ' (' + n++ + ').md';
					const yaml = stringifyYaml({ title: ref.title || '', Doi: ref.doi || '', status: '未所蔵', citation: ref.text });
					file = await vault.create(path, '---\n' + yaml.trimEnd() + '\n---\n\n# Links\n- Source: [[]]\n- Translation: [[]]\n\n# Notes\n');
					known.set(key, [file]);
				}
				if (matches.length <= 1) link = fileManager.generateMarkdownLink(file, this.note.path);
			}
			rows.push(link ? { ref, link } : { ref, link: unresolvedLink(ref), unresolved: true });
		}
		if (requireApiVersion('1.5.7')) await vault.process(this.note, content => {
			check(content);
			return addReferenceLines(content, rows);
		});
	}
}

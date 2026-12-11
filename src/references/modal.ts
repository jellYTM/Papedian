import { App, FuzzySuggestModal, Modal, Notice, Setting, TFile } from 'obsidian';
import { lookupRecord } from '../metadata/crossref';
import { isMetaNote, readNoteProperties, storedDoi } from '../metadata/note';
import { Citation, citationKey, crossrefCitations, pastedCitations } from './citation';
import { saveReferences } from './save';
import { referenceWrites } from './ref-paths';

class NotePicker extends FuzzySuggestModal<TFile> {
	constructor(app: App, private source: TFile, private choose: (file: TFile) => void) { super(app); }
	getItems() { return this.app.vault.getMarkdownFiles().filter(file => file !== this.source && isMetaNote(file)); }
	getItemText(file: TFile) { return file.path; }
	onChooseItem(file: TFile) { this.choose(file); }
}

export class ReferenceModal extends Modal {
	private refs = new Map<string, Citation>();
	private doi?: string;
	private closed = false;
	private pasted = '';
	private targets = new Map<string, TFile | 'create'>();

	constructor(app: App, private note: TFile, private enabled: () => boolean,
		private record?: { doi: string; references: unknown }, private lookupCited = () => false) { super(app); }

	async onOpen() {
		this.titleEl.setText('参考文献を取り込む');
		try {
			this.doi = storedDoi(readNoteProperties(await this.app.vault.read(this.note)));
			if (this.closed) return;
			if (this.enabled() && this.doi) {
				this.contentEl.setText('Crossref に照会しています…');
				const record = this.record?.doi === this.doi ? this.record : await lookupRecord(this.doi, () => !this.closed && this.enabled());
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
			new Setting(row).setName(target instanceof TFile ? target.basename : target === 'create' ? '未所蔵として登録' : '自動照合（未登録なら引用ノートを作成）')
				.addButton(b => b.setButtonText('既存ノートを選ぶ').onClick(() =>
					new NotePicker(this.app, this.note, file => { this.targets.set(key, file); this.render(''); }).open()))
				.addButton(b => b.setButtonText('未所蔵にする').onClick(() => { this.targets.set(key, 'create'); this.render(''); }));
		}
		new Setting(this.contentEl).addButton(button => button.setButtonText(`${this.refs.size} 件を反映`).setCta().onClick(async () => {
			if (referenceWrites.has(this.app)) {
				new Notice('別の参考文献を保存中です。完了後に再試行してください。');
				return;
			}
			referenceWrites.add(this.app);
			this.contentEl.setText('参考文献を保存しています…');
			try {
				await this.save();
				new Notice('参考文献を反映しました。');
				this.close();
			} catch (error) { this.render(String(error)); }
			finally { referenceWrites.delete(this.app); }
		}));
	}

	private save() {
		return saveReferences(this.app, this.note, this.doi, this.refs.values(), this.targets, undefined, () => !this.closed && this.lookupCited());
	}
}

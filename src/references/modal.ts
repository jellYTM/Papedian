import { WorkForm } from '../work-form';
import { App, FuzzySuggestModal, Notice, Setting, TFile } from 'obsidian';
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

export class ReferenceModal extends WorkForm {
	private refs = new Map<string, Citation>();
	private doi?: string;
	private closed = false;
	private draft = '';
	private targets = new Map<string, TFile>();

	constructor(app: App, private note: TFile, private record?: { doi: string; references: unknown }, private lookupCited = () => false) { super(app); }

	async onOpen() {
		this.titleEl.setText(this.record ? '参考文献を取り込む' : 'この論文の参考文献を手動で追加');
		try {
			this.doi = storedDoi(readNoteProperties(await this.app.vault.read(this.note)));
			if (this.closed) return;
			if (!this.record) {
				this.render('');
				return;
			}
			if (!this.doi || this.record.doi !== this.doi) {
				this.contentEl.setText('引用元の DOI が変わりました。書誌情報を取得し直してください。');
				return;
			}
			this.merge(crossrefCitations(this.record.references));
			this.render(this.refs.size ? '' : 'Crossref に取得できる参考文献がありません。');
		} catch (error) { if (!this.closed) this.contentEl.setText(String(error)); }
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
		if (!this.record) {
			new Setting(this.contentEl).setName('参考文献を1行に1件入力')
				.setDesc('論文名｜DOI または 文献番号｜論文名｜DOI の形式。DOI が不明なら論文名だけでも追加できます。')
				.addTextArea(t => {
					t.inputEl.rows = 5;
					t.setPlaceholder('Sleep in jellyfish｜10.1234/example').setValue(this.draft).onChange(value => { this.draft = value; });
				});
			new Setting(this.contentEl).addButton(b => b.setButtonText('候補に追加').onClick(() => {
				try {
					const rows = pastedCitations(this.draft, this.refs.size);
					if (!rows.length) throw new Error('論文名を入力してください。');
					if (this.doi && rows.some(ref => ref.doi === this.doi)) throw new Error('引用元と同じ DOI が含まれています。');
					const count = this.refs.size;
					this.merge(rows);
					this.draft = '';
					this.render(this.refs.size - count < rows.length ? '重複する候補は1件にまとめました。' : '');
				} catch (error) { new Notice(String(error)); }
			}));
		}
		if (!this.refs.size) return;
		const list = this.contentEl.createEl('ol');
		for (const [key, ref] of this.refs) {
			const row = list.createEl('li', { text: ref.text });
			if (!this.record && ref.doi) row.createEl('small', { text: ' · ' + ref.doi });
			const target = this.targets.get(key);
			const setting = new Setting(row).setName(target instanceof TFile ? target.basename : '自動照合（未登録なら引用ノートを作成）')
				.addButton(b => b.setButtonText('既存ノートを選ぶ').onClick(() =>
					new NotePicker(this.app, this.note, file => { this.targets.set(key, file); this.render(''); }).open()))
				.addButton(b => b.setButtonText('自動照合に戻す').setDisabled(!target).onClick(() => { this.targets.delete(key); this.render(''); }));
			if (!this.record) setting.addButton(b => b.setButtonText('候補から外す').onClick(() => {
				this.refs.delete(key);
				this.targets.delete(key);
				this.render('');
			}));
		}
		new Setting(this.contentEl).addButton(button => button.setButtonText(`${this.refs.size} 件を反映`).setCta().onClick(async () => {
			if (this.draft.trim()) {
				new Notice('入力中の文献を候補に追加するか、入力欄を空にしてください。');
				return;
			}
			if (referenceWrites.has(this.app)) {
				new Notice('別の参考文献を保存中です。完了後に再試行してください。');
				return;
			}
			referenceWrites.add(this.app);
			this.contentEl.setText('参考文献を保存しています…');
			try {
				await this.save();
				if (this.closed) return;
				new Notice('参考文献を反映しました。');
				this.close();
			} catch (error) { this.render(String(error)); }
			finally { referenceWrites.delete(this.app); }
		}));
	}

	private save() {
		return saveReferences(this.app, this.note, this.doi, this.refs.values(), this.targets, undefined, () => !this.closed && this.lookupCited(), () => !this.closed);
	}
}

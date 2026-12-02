import { App, Modal, Notice, Setting, TFile } from 'obsidian';
import { lookupRecord, PaperMetadata } from './crossref';
import { normalizeDoi } from './doi';
import { applyWork, missingProperties, readNoteProperties, storedDoi } from './note';
import { pdfDois, sourcePdf } from './pdf';

function message(error: unknown) {
	return error instanceof Error ? error.message : String(error);
}

export class MetadataModal extends Modal {
	private closed = false;
	private properties: Record<string, unknown> = {};
	private originalDoi?: string;
	private candidates: string[] = [];

	constructor(app: App, private note: TFile, private enabled: () => boolean,
		private showReferences?: (note: TFile, doi: string, references: unknown) => void) {
		super(app);
	}

	async onOpen() {
		this.titleEl.setText('論文の書誌情報を取得');
		this.contentEl.setText('メタノートを確認しています…');
		try {
			const content = await this.app.vault.read(this.note);
			if (this.closed) return;
			this.properties = readNoteProperties(content);
			this.originalDoi = storedDoi(this.properties);
			if (this.originalDoi) {
				await this.lookup(this.originalDoi);
				return;
			}
			const pdf = sourcePdf(this.app, this.note, content);
			if (pdf) {
				this.contentEl.setText('PDF の先頭ページと文書情報を確認しています…');
				try {
					this.candidates = await pdfDois(this.app, pdf);
				} catch {
					this.showInput('', 'PDF を読み取れませんでした。DOI を入力できます。');
					return;
				}
			}
			if (this.candidates.length === 1 && this.candidates[0]) await this.lookup(this.candidates[0]);
			else this.showInput('', this.candidates.length ? 'この論文の DOI を選んでください。' : 'DOI を入力してください。');
		} catch (error) {
			if (!this.closed) this.contentEl.setText(message(error));
		}
	}

	onClose() {
		this.closed = true;
		this.contentEl.empty();
	}

	private showInput(value: string, hint: string) {
		if (this.closed) return;
		this.contentEl.empty();
		this.contentEl.createEl('p', { text: hint });
		if (this.candidates.length > 1) {
			for (const doi of this.candidates) {
				new Setting(this.contentEl).setName(doi).addButton(button =>
					button.setButtonText('照会').onClick(() => this.lookup(doi)));
			}
		}
		new Setting(this.contentEl).setName('DOI').addText(input => {
			input.inputEl.readOnly = !!this.originalDoi;
			input.setValue(value).onChange(text => { value = text; });
		});
		new Setting(this.contentEl).addButton(button =>
			button.setButtonText('Crossref に照会').setCta().onClick(() => this.lookup(value)));
	}

	private async lookup(input: string) {
		if (this.closed) return;
		if (!this.enabled()) {
			this.contentEl.setText('設定で Crossref への照会を有効にしてください。');
			return;
		}
		const doi = normalizeDoi(input);
		if (!doi) {
			this.showInput(input, 'DOI または https://doi.org/ で始まる URL を入力してください。');
			return;
		}
		this.contentEl.setText('Crossref に書誌情報を照会しています…');
		try {
			const { work, references } = await lookupRecord(doi);
			if (!this.closed) this.preview(work, references);
		} catch (error) {
			this.showInput(input, message(error));
		}
	}

	private preview(work: PaperMetadata, references: unknown) {
		this.contentEl.empty();
		this.contentEl.createEl('p', { text: this.note.path });
		const labels = { title: 'タイトル', author: '著者', year: '出版年', journal: '掲載誌', Doi: 'DOI' };
		const details = this.contentEl.createEl('dl');
		for (const key of ['title', 'author', 'year', 'journal', 'Doi'] as const) {
			const value = work[key];
			if (value === undefined) continue;
			details.createEl('dt', { text: labels[key] });
			details.createEl('dd', { text: Array.isArray(value) ? value.join('、') : String(value) });
		}
		const fields = Object.keys(missingProperties(this.properties, work));
		this.contentEl.createEl('p', { text: fields.length ? `補完する空欄：${fields.join('、')}` : '補完できる空欄はありません。' });
		const actions = new Setting(this.contentEl);
		const hasReferences = Array.isArray(references) && references.length > 0;
		if (this.originalDoi && this.showReferences) actions.addButton(button => button.setButtonText('参考文献を確認')
			.onClick(() => this.showReferences?.(this.note, work.Doi, references)));
		if (!this.originalDoi) actions.addButton(button => button.setButtonText('DOI を選び直す')
			.onClick(() => this.showInput(work.Doi, '照会する DOI を確認してください。')));
		if (fields.length) actions.addButton(button => button.setButtonText('空欄に反映').setCta().onClick(async () => {
			button.buttonEl.disabled = true;
			try {
				const count = await applyWork(this.app, this.note, this.originalDoi, work);
				new Notice(count ? `書誌情報を ${count} 項目補完しました。` : '補完できる空欄はありません。');
				this.close();
				if (hasReferences) this.showReferences?.(this.note, work.Doi, references);
			} catch (error) {
				if (!this.closed) this.contentEl.setText(message(error));
			}
		}));
	}
}

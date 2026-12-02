import { App, FuzzySuggestModal, Notice, TFile, TFolder, Vault } from 'obsidian';
import { ExistingMeta, INBOX, PaperImporter } from './import-paper';

export class InboxPicker extends FuzzySuggestModal<TFile> {
	constructor(app: App, private readonly importer: PaperImporter, private readonly onImported: (note: TFile) => void, private target?: ExistingMeta) {
		super(app);
		this.setPlaceholder('取り込む論文を選択');
	}

	getItems(): TFile[] {
		const inbox = this.app.vault.getAbstractFileByPath(INBOX);
		const files: TFile[] = [];
		if (inbox instanceof TFolder) {
			Vault.recurseChildren(inbox, item => {
				if (item instanceof TFile) files.push(item);
			});
		}
		return files;
	}

	getItemText(file: TFile): string {
		return file.path;
	}

	onChooseItem(file: TFile): void {
		void this.importPaper(file);
	}

	private async importPaper(file: TFile): Promise<void> {
		let note: TFile;
		try {
			note = await this.importer.run(file, this.target);
			new Notice(`取り込みました：${file.path}`);
		} catch (error) {
			new Notice(`取り込みを完了できませんでした。\n${error instanceof Error ? error.message : String(error)}`, 10000);
			return;
		}
		this.onImported(note);
	}
}

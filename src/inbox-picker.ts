import { App, FuzzySuggestModal, Modal, Notice, Setting, TFile, TFolder, Vault } from 'obsidian';
import { INBOX, PaperImporter } from './import-paper';
import { isMetaNote } from './metadata/note';
import { prepareReference } from './references/attach';
import { existingMeta } from './references/holding';

export class InboxPicker extends FuzzySuggestModal<TFile> {
	constructor(app: App, private readonly importer: PaperImporter, private readonly onImported: (note: TFile) => void,
		private context: TFile | null = null) {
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
		const note = this.context;
		const ref = note?.extension === 'md' && note.path.startsWith('99_refs/(ref)');
		if (!note || (!ref && !(isMetaNote(note) && this.app.metadataCache.getFileCache(note)?.frontmatter?.status === '未所蔵'))) {
			void this.importPaper(file);
			return;
		}
		const choice = new Modal(this.app);
		choice.titleEl.setText('開いているノートの原本ですか？');
		choice.contentEl.createEl('p', { text: file.path });
		choice.contentEl.createEl('p', { text: note.path });
		new Setting(choice.contentEl)
			.addButton(b => b.setButtonText('通常の取り込み').onClick(() => {
				choice.close();
				void this.importPaper(file);
			}))
			.addButton(b => b.setButtonText('このノートに紐付ける').setCta().onClick(() => {
				choice.close();
				void this.importPaper(file, note, ref);
			}));
		choice.open();
	}

	private async importPaper(file: TFile, target?: TFile, ref = false): Promise<void> {
		let note: TFile;
		try {
			const prepare = target && ref ? await prepareReference(this.app, target, file) : undefined;
			const holding = target && !ref ? existingMeta(this.app, target) : undefined;
			note = await this.importer.run(file, holding, prepare);
			new Notice(`取り込みました：${file.path}`);
		} catch (error) {
			new Notice(`取り込みを完了できませんでした。\n${error instanceof Error ? error.message : String(error)}`, 10000);
			return;
		}
		try {
			await this.app.workspace.getLeaf('tab').openFile(note, { active: true });
		} catch (error) {
			new Notice(`取り込みは完了しましたが、メタノートを開けませんでした。\n${note.path}\n${String(error)}`);
		}
		this.onImported(note);
	}
}

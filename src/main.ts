import { Notice, Plugin, TFile } from 'obsidian';
import { BatchMetadataModal } from './metadata/batch';
import { GraphModal } from './graph/modal';
import { PaperImporter } from './import-paper';
import { InboxPicker } from './inbox-picker';
import { DEFAULT_SETTINGS, PapedianSettings, PapedianSettingTab } from './settings';
import { MetadataModal } from './metadata/modal';
import { isMetaNote } from './metadata/note';
import { ReferenceModal } from './references/modal';
import { migrateReferencePaths, registerReferenceResolution } from './references/unresolved';
import { existingMeta, matchHolding } from './references/holding';
import { repairPaperLinks } from './repair-paper-links';

export default class Papedian extends Plugin {
	settings!: PapedianSettings;

	async onload() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData() as Partial<PapedianSettings>);
		this.addSettingTab(new PapedianSettingTab(this.app, this));
		registerReferenceResolution(this);
		const importer = new PaperImporter(this.app, file => matchHolding(this.app, file));
		const enabled = () => this.settings.crossrefEnabled === true;
		let active = true;
		let modal: MetadataModal | ReferenceModal | GraphModal | BatchMetadataModal | undefined;
		const showReferences = (note: TFile, record?: { doi: string; references: unknown }) => {
			if (!active) return;
			modal?.close();
			modal = new ReferenceModal(this.app, note, enabled, record);
			modal.open();
		};
		const showMetadata = (note: TFile) => {
			if (!active) return;
			if (!enabled()) {
				new Notice('Papedian の設定で Crossref への照会を有効にしてください。');
				return;
			}
			modal?.close();
			modal = new MetadataModal(this.app, note, enabled, (file, doi, references) => showReferences(file, { doi, references }));
			modal.open();
		};
		this.register(() => {
			active = false;
			modal?.close();
		});
		this.addCommand({
			id: 'batch-complete-papers',
			name: '論文情報・参考文献・リンクを一括補完',
			callback: () => {
				modal?.close();
				modal = new BatchMetadataModal(this.app, enabled);
				modal.open();
			},
		});
		this.addCommand({
			id: 'open-citation-graph',
			name: '論文の引用グラフを開く',
			callback: () => {
				modal?.close();
				modal = new GraphModal(this.app);
				modal.open();
			},
		});
		this.addCommand({
			id: 'migrate-reference-titles',
			name: '未作成の引用リンクを論文名に更新',
			callback: async () => {
				try {
					const count = await migrateReferencePaths(this.app);
					new Notice(`${count} 件のメタノートの引用リンクを更新しました。`);
				} catch (error) { new Notice(String(error)); }
			},
		});
		this.addCommand({
			id: 'repair-paper-links',
			name: '原本と翻訳ノートのリンクを補完',
			checkCallback: checking => {
				const note = this.app.workspace.getActiveFile();
				if (!isMetaNote(note)) return false;
				if (!checking) void repairPaperLinks(this.app, note);
				return true;
			},
		});
		this.addCommand({
			id: 'attach-unowned-paper',
			name: '未所蔵ノートに原本を取り込む',
			checkCallback: checking => {
				const note = this.app.workspace.getActiveFile();
				if (!isMetaNote(note) || this.app.metadataCache.getFileCache(note)?.frontmatter?.status !== '未所蔵') return false;
				if (!checking) new InboxPicker(this.app, importer, () => {
					if (enabled()) showMetadata(note);
				}, existingMeta(this.app, note)).open();
				return true;
			},
		});
		this.addCommand({
			id: 'import-paper-references',
			name: '参考文献を取り込む',
			checkCallback: checking => {
				const note = this.app.workspace.getActiveFile();
				if (!isMetaNote(note)) return false;
				if (!checking) showReferences(note);
				return true;
			},
		});
		this.addCommand({
			id: 'make-new-directory',
			name: 'Make new directory',
			callback: () => new InboxPicker(this.app, importer, note => {
				if (enabled()) showMetadata(note);
			}).open(),
		});
		this.addCommand({
			id: 'fetch-paper-metadata',
			name: '論文の書誌情報を取得',
			checkCallback: checking => {
				const note = this.app.workspace.getActiveFile();
				if (!isMetaNote(note)) return false;
				if (!checking) showMetadata(note);
				return true;
			},
		});
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

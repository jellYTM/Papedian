import { Modal, Notice, Plugin, TFile } from 'obsidian';
import { BatchMetadataModal } from './metadata/batch';
import { registerReadingList } from './reading-list';
import { registerGraphCommands } from './graph/commands';
import { MaterializeModal, materializeWithProgress, pendingReferences } from './references/materialize';
import { PaperImporter } from './import-paper';
import { InboxPicker } from './inbox-picker';
import { DEFAULT_SETTINGS, PapedianSettings, PapedianSettingTab } from './settings';
import { MetadataModal } from './metadata/modal';
import { isMetaNote } from './metadata/note';
import { CitationAuditModal } from './references/audit-modal';
import { ReferenceModal } from './references/modal';
import { registerReferenceResolution } from './references/unresolved';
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
		const lookupCited = () => active && enabled() && this.settings.lookupCited === true;
		let active = true;
		let modal: Modal | undefined;
		const show = (next: Modal) => {
			if (!active) return;
			modal?.close();
			modal = next;
			next.open();
		};
		const showReferences = (note: TFile, record?: { doi: string; references: unknown }) => {
			if (!active) return;
			show(new ReferenceModal(this.app, note, enabled, record, lookupCited));
		};
		const showMetadata = (note: TFile) => {
			if (!active) return;
			if (!enabled()) {
				new Notice('Papedian の設定で Crossref への照会を有効にしてください。');
				return;
			}
			show(new MetadataModal(this.app, note, enabled, (file, doi, references) => showReferences(file, { doi, references })));
		};
		this.register(() => {
			active = false;
			modal?.close();
		});
		this.addCommand({
			id: 'materialize-cited-papers',
			name: '引用先を専用フォルダに保存・補完',
			callback: async () => {
				const run = () => materializeWithProgress(this.app, lookupCited, () => active);
				try {
					const pending = await pendingReferences(this.app);
					if (!active) return;
					if (!pending.rows) {
						await run();
						return;
					}
					show(new MaterializeModal(this.app, pending, lookupCited(), run));
				} catch (error) { new Notice(String(error)); }
			},
		});
		this.addCommand({
			id: 'audit-citation-links',
			name: '引用リンクと DOI を確認・修復',
			callback: () => show(new CitationAuditModal(this.app)),
		});
		registerGraphCommands(this, show);
		registerReadingList(this);
		this.addCommand({
			id: 'batch-complete-papers',
			name: '論文情報・参考文献・リンクを一括補完',
			callback: () => {
				show(new BatchMetadataModal(this.app, enabled, lookupCited));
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

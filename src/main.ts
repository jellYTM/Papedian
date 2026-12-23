import { WorkTabs } from './work-tabs';
import { Command, Modal, Notice, Plugin, TFile } from 'obsidian';
import { GraphSearch } from './graph/highlight';
import { GraphFiles } from './graph/files';
import { checkedConfig, defaultClusters } from './graph/topics';
import { CommandMenu } from './command-menu';
import { BatchMetadataModal } from './metadata/batch';
import { registerReadingList } from './reading-list';
import { registerPaperSidebar } from './paper-sidebar';
import { registerGraphCommands } from './graph/commands';
import { PaperImporter } from './import-paper';
import { registerSetup } from './setup';
import { InboxPicker } from './inbox-picker';
import { DEFAULT_SETTINGS, PapedianSettings, PapedianSettingTab } from './settings';
import { MetadataModal } from './metadata/modal';
import { isMetaNote } from './metadata/note';
import { MatchModal } from './references/match-modal';
import { CleanupModal } from './references/cleanup-modal';
import { CitationAuditModal } from './references/audit-modal';
import { ReferenceModal } from './references/modal';
import { registerReferenceResolution } from './references/unresolved';
import { matchHolding } from './references/holding';
import { repairPaperLinks } from './repair-paper-links';

export default class Papedian extends Plugin {
	settings!: PapedianSettings;
	work!: WorkTabs;
	applyReadingListSetting!: () => void;
	graphFiles?: GraphFiles;
	graphSearch!: GraphSearch;
	clusters = defaultClusters();
	refreshClusters?: () => void;

	private readonly menuCommands: Command[] = [];

	addMenuCommand(command: Command) {
		// Keep the original label before Obsidian adds the plugin prefix.
		this.menuCommands.push({ ...command });
		if (this.settings.individualCommands === true) this.addCommand(command);
	}

	async onload() {
		this.menuCommands.length = 0;
		this.work = new WorkTabs(this);
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData() as Partial<PapedianSettings>);
		if (this.app.vault?.adapter) {
			const files = new GraphFiles(this.app.vault);
			try {
				const migrated = this.settings.graphHistory || this.settings.graphPresets || !this.settings.basePresetInitialized;
				await files.migrate(this.settings);
				this.settings.graphHistory = await files.read('history');
				this.settings.graphPresets = [];
				this.graphFiles = files;
				if (migrated) await this.saveSettings();
				const latest = await files.loadClusters();
				this.clusters = this.settings.clusterOverride ? checkedConfig(this.settings.clusterOverride) : latest ?? defaultClusters();
			} catch (error) { new Notice('グラフ設定の読み込みに失敗しました。' + String(error), 0); }
		}
		this.addSettingTab(new PapedianSettingTab(this.app, this));
		registerSetup(this);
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
		const showReferences = (note: TFile, record: { doi: string; references: unknown }) => {
			if (!active) return;
			void this.work.open('references:' + note.path, '参考文献・' + note.basename, () => new ReferenceModal(this.app, note, record, lookupCited));
		};
		const showMetadata = (note: TFile) => {
			if (!active) return;
			if (!enabled()) {
				new Notice('Papedian の設定で Crossref への照会を有効にしてください。');
				return;
			}
			void this.work.open('metadata:' + note.path, '書誌情報・' + note.basename, () => new MetadataModal(this.app, note, enabled, (file, doi, references) => showReferences(file, { doi, references })));
		};
		this.register(() => {
			active = false;
			modal?.close();
		});

		this.addMenuCommand({
			id: 'make-new-directory',
			name: '【論文の追加】00_inboxの論文のPDFを取り入れる',
			callback: () => new InboxPicker(this.app, importer, note => {
				if (enabled()) showMetadata(note);
			}, this.app.workspace.getActiveFile()).open(),
		});
		this.addMenuCommand({
			id: 'fetch-paper-metadata',
			name: '【書誌情報の登録】DOI から書誌情報と参考文献を取得',
			checkCallback: checking => {
				const note = this.app.workspace.getActiveFile();
				if (!isMetaNote(note)) return false;
				if (!checking) showMetadata(note);
				return true;
			},
		});

		this.applyReadingListSetting = registerReadingList(this);
		registerPaperSidebar(this);
		this.graphSearch = new GraphSearch(this);
		registerGraphCommands(this, show);

		this.addMenuCommand({
			id: 'batch-complete-papers',
			name: '【補完・修復】すべてのファイルの書誌情報・参考文献・PDFと翻訳へのリンクを一括補完',
			callback: () => {
				void this.work.open('batch', '一括補完', () => new BatchMetadataModal(this.app, enabled, lookupCited));
			},
		});
		this.addMenuCommand({
			id: 'repair-paper-links',
			name: '【補完・修復】(meta)ファイルに、PDFと(translate)ファイルへのリンクを補完',
			checkCallback: checking => {
				const note = this.app.workspace.getActiveFile();
				if (!isMetaNote(note)) return false;
				if (!checking) void repairPaperLinks(this.app, note);
				return true;
			},
		});
		this.addMenuCommand({
			id: 'import-paper-references',
			name: '【補完・修復】この論文の参考文献を手動で追加',
			checkCallback: checking => {
				const note = this.app.workspace.getActiveFile();
				if (!isMetaNote(note)) return false;
				if (!checking) void this.work.open('manual-references:' + note.path, '参考文献の手動追加・' + note.basename,
					() => new ReferenceModal(this.app, note, undefined, lookupCited));
				return true;
			},
		});
		this.addMenuCommand({
			id: 'match-citations-without-doi',
			name: '【補完・修復】DOI のない引用をタイトルで照合する',
			callback: () => this.work.open('match', '引用の照合', () => new MatchModal(this.app)),
		});
		this.addMenuCommand({
			id: 'audit-citation-links',
			name: '【補完・修復】参考文献の内部リンクを確認・修正',
			callback: () => this.work.open('audit', '引用リンクの修復', () => new CitationAuditModal(this.app)),
		});
		this.addMenuCommand({
			id: 'cleanup-retired-refs',
			name: '【補完・修復】孤立した(ref)ファイルを確認・整理',
			callback: () => this.work.open('cleanup', '引用ノートの整理', () => new CleanupModal(this.app)),
		});

		const openMenu = () => show(new CommandMenu(this.app, this.menuCommands));
		this.addCommand({ id: 'open-grouped-menu', name: '【一覧】コマンド一覧を開く', callback: openMenu });
		this.addRibbonIcon('list', 'Papedian のコマンド一覧', openMenu);
	}

	async saveSettings() {
		const data = { ...this.settings };
		if (this.graphFiles) {
			delete data.graphHistory;
			delete data.graphPresets;
		}
		await this.saveData(data);
	}
}

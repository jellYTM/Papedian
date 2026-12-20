import { Command, Modal, Notice, Plugin, TFile } from 'obsidian';
import { GraphFiles } from './graph/files';
import { checkedConfig, defaultClusters } from './graph/topics';
import { CommandMenu } from './command-menu';
import { BatchMetadataModal } from './metadata/batch';
import { registerReadingList } from './reading-list';
import { registerPaperSidebar } from './paper-sidebar';
import { registerGraphCommands } from './graph/commands';
import { MaterializeModal, materializeWithProgress, pendingReferences } from './references/materialize';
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
import { existingMeta, matchHolding } from './references/holding';
import { repairPaperLinks } from './repair-paper-links';

export default class Papedian extends Plugin {
	settings!: PapedianSettings;
	graphFiles?: GraphFiles;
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
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData() as Partial<PapedianSettings>);
		if (this.app.vault?.adapter) {
			const files = new GraphFiles(this.app.vault);
			try {
				await files.migrate(this.settings);
				const migrated = this.settings.graphHistory || this.settings.graphPresets;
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

		this.addMenuCommand({
			id: 'make-new-directory',
			name: '【論文の追加】原本から論文ノートを作る',
			callback: () => new InboxPicker(this.app, importer, note => {
				if (enabled()) showMetadata(note);
			}).open(),
		});
		this.addMenuCommand({
			id: 'attach-unowned-paper',
			name: '【論文の追加】未所蔵ノートに原本を取り込む',
			checkCallback: checking => {
				const note = this.app.workspace.getActiveFile();
				if (!isMetaNote(note) || this.app.metadataCache.getFileCache(note)?.frontmatter?.status !== '未所蔵') return false;
				if (!checking) new InboxPicker(this.app, importer, () => {
					if (enabled()) showMetadata(note);
				}, existingMeta(this.app, note)).open();
				return true;
			},
		});

		this.addMenuCommand({
			id: 'fetch-paper-metadata',
			name: '【書誌情報の登録】DOI から書誌情報と参考文献を取得する',
			checkCallback: checking => {
				const note = this.app.workspace.getActiveFile();
				if (!isMetaNote(note)) return false;
				if (!checking) showMetadata(note);
				return true;
			},
		});

		this.addMenuCommand({
			id: 'batch-complete-papers',
			name: '【補完・修復】書誌情報・参考文献・リンクを一括補完する',
			callback: () => {
				show(new BatchMetadataModal(this.app, enabled, lookupCited));
			},
		});
		this.addMenuCommand({
			id: 'import-paper-references',
			name: '【補完・修復】この論文の参考文献を追加する',
			checkCallback: checking => {
				const note = this.app.workspace.getActiveFile();
				if (!isMetaNote(note)) return false;
				if (!checking) showReferences(note);
				return true;
			},
		});
		this.addMenuCommand({
			id: 'repair-paper-links',
			name: '【補完・修復】原本と翻訳へのリンクを補う',
			checkCallback: checking => {
				const note = this.app.workspace.getActiveFile();
				if (!isMetaNote(note)) return false;
				if (!checking) void repairPaperLinks(this.app, note);
				return true;
			},
		});
		this.addMenuCommand({
			id: 'materialize-cited-papers',
			name: '【補完・修復】引用先ノートを作成・更新する',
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
		this.addMenuCommand({
			id: 'match-citations-without-doi',
			name: '【補完・修復】DOI のない引用をタイトルで照合する',
			callback: () => show(new MatchModal(this.app)),
		});
		this.addMenuCommand({
			id: 'audit-citation-links',
			name: '【補完・修復】グラフの引用リンクを確認・修正する',
			callback: () => show(new CitationAuditModal(this.app)),
		});
		this.addMenuCommand({
			id: 'cleanup-retired-refs',
			name: '【補完・修復】孤立した引用ノートを確認・整理する',
			callback: () => show(new CleanupModal(this.app)),
		});

		registerReadingList(this);
		registerPaperSidebar(this);
		registerGraphCommands(this, show);

		const openMenu = () => show(new CommandMenu(this.app, this.menuCommands));
		this.addCommand({ id: 'open-grouped-menu', name: '【一覧】ジャンル別にコマンドを開く', callback: openMenu });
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

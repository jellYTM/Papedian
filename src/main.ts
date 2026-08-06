import {
	App,
	Editor,
	FuzzyMatch,
	FuzzySuggestModal,
	MarkdownView,
	MarkdownFileInfo,
	Modal,
	Notice,
	Plugin,
	renderResults,
	Setting,
	Vault,
	TFile
} from 'obsidian';
import {
	DEFAULT_SETTINGS,
	MyPluginSettings,
	SampleSettingTab,
} from './settings';

export default class Papedian extends Plugin {
	settings!: MyPluginSettings;

	async onload() {
		await this.loadSettings();

		// This adds a simple command that can be triggered anywhere
		this.addCommand({
			id: 'make-new-directory',
			name: 'Make new directory',
			callback: () => {
				new FileSelectModal(this.app, async (file) => {
					const name = file.name
					const basename = file.basename

					new Notice(`Accept ${name}`)

					// 02_assets/00_template_directoryをコピー
					const targetFolder = this.app.vault.getAbstractFileByPath("02_assets/00_template_directory");
					if (targetFolder) {
						await this.app.vault.copy(targetFolder, `02_assets/${basename}`)
					} else {
						new Notice("02_assets/00_template_directoryが存在しません")
					}

					// translateファイルのリネーム
					const translateFile = this.app.vault.getAbstractFileByPath(`02_assets/${basename}/(translate).md`);
					if (translateFile) {
						this.app.fileManager.renameFile(translateFile, `02_assets/${basename}/(translate)${basename}.md`)
					} else {
						new Notice(`02_assets/${basename}/(translate).mdが存在しません。`)
					}

					// 00_inbox内の論文ファイルを02_assets/${name}下に移動
					const paperFile = this.app.vault.getAbstractFileByPath(`00_inbox/${name}`);
					if (paperFile) {
						this.app.fileManager.renameFile(paperFile, `02_assets/${basename}/${name}`)
					} else {
						new Notice(`00_inbox/${name}が存在しません。`)
					}

					// 99_templates/meta_template.mdを01_meta/(meta)${name}にコピー・リネーム
					const metaFile = this.app.vault.getAbstractFileByPath("99_templates/meta_template.md");
					
					if (metaFile) {
						await this.app.vault.copy(metaFile, `01_meta/(meta)${basename}.md`)
					} else {
						new Notice("99_templates/meta_template.mdが存在しません。")
					}

				}).open();
			},
		});

		// This adds a settings tab so the user can configure various aspects of the plugin
		this.addSettingTab(new SampleSettingTab(this.app, this));

		// When registering intervals, this function will automatically clear the interval when the plugin is disabled.
		this.registerInterval(
			window.setInterval(() => console.log('setInterval'), 5 * 60 * 1000),
		);
	}

	onunload() {}

	async loadSettings() {
		this.settings = Object.assign(
			{},
			DEFAULT_SETTINGS,
			(await this.loadData()) as Partial<MyPluginSettings>,
		);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

class FileSelectModal extends FuzzySuggestModal<TFile> {
	onSubmit: (item: TFile) => void;

    constructor(app: App, onSubmit: (item: TFile) => void) {
        super(app);
        this.onSubmit = onSubmit;
    }

	getItemText(item: TFile): string {  	
        return item.name;  
    }  
  
    getItems(): TFile[] {  
		const allFiles = this.app.vault.getFiles();

		const inboxFiles = allFiles.filter(file => {
			const isInInbox = file.path.startsWith("00_inbox/");
			return isInInbox
		});

		return inboxFiles
	}
  
    renderSuggestion(match: FuzzyMatch<TFile>, el: HTMLElement) {  
       const titleEl = el.createDiv();  
       renderResults(titleEl, match.item.name, match.match);  

       const authorEl = el.createEl('small');  
       const offset = -(match.item.path.length + 1);  
       renderResults(authorEl, match.item.path, match.match, offset);  
    }  
  
    onChooseItem(file: TFile, evt: MouseEvent | KeyboardEvent) {  
       this.onSubmit(file)
    }
}

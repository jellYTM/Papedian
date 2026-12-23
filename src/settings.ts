import { App, PluginSettingTab, Setting } from 'obsidian';
import type Papedian from './main';

import type { GraphSnapshot } from './graph/history';
import type { Highlight } from './graph/highlight';
import type { YearGroup, YearRange } from './graph/year-colors';

export interface PapedianSettings {
	crossrefEnabled: boolean;
	individualCommands?: boolean;
	keepReadingListOpen?: boolean;
	showClusters?: boolean;
	clusterOverride?: import('./graph/topics').ClusterConfig;
	lookupCited?: boolean;
	yearGroups?: YearGroup[];
	yearRange?: YearRange;
	graphPresets?: GraphSnapshot[];
	basePresetInitialized?: boolean;
	graphHistory?: GraphSnapshot[];
	graphHighlight?: Highlight;
}

export const DEFAULT_SETTINGS: PapedianSettings = {
	crossrefEnabled: false,
	keepReadingListOpen: true,
};

export class PapedianSettingTab extends PluginSettingTab {
	plugin: Papedian;

	constructor(app: App, plugin: Papedian) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;

		containerEl.empty();

		new Setting(containerEl).setName('右サイドバーに論文一覧を常に表示')
			.setDesc('起動時に一覧を開き、タブを閉じても再表示します。ほかのタブへの切り替えやサイドバーの折りたたみはできます。')
			.addToggle(toggle => toggle.setValue(this.plugin.settings.keepReadingListOpen === true).onChange(async value => {
				this.plugin.settings.keepReadingListOpen = value;
				this.plugin.applyReadingListSetting();
				await this.plugin.saveSettings();
			}));

		new Setting(containerEl).setName('標準パレットにも個別コマンドを登録')
			.setDesc('個別のホットキーを使う場合にオンにします。変更はプラグインの再読み込み後に反映されます。')
			.addToggle(toggle => toggle.setValue(this.plugin.settings.individualCommands === true).onChange(async value => {
				this.plugin.settings.individualCommands = value;
				await this.plugin.saveSettings();
			}));

		new Setting(containerEl)
			.setName('Crossref から書誌情報を取得')
			.setDesc('書誌情報や参考文献を取得するときに論文の DOI を Crossref に送信します。PDF の解析は端末内で行います。')
			.addToggle(toggle =>
				toggle
					.setValue(this.plugin.settings.crossrefEnabled === true)
					.onChange(async (value) => {
						this.plugin.settings.crossrefEnabled = value;
						await this.plugin.saveSettings();
					}),
			);
		new Setting(containerEl).setName('引用先の DOI も Crossref に照会')
			.setDesc('Crossref が有効なとき、参考文献の保存・補完時に各引用先の DOI を送信し、論文名・著者・出版年を取得します。Crossref に照会した文献と接続元が伝わります。')
			.addToggle(toggle => toggle.setValue(this.plugin.settings.lookupCited === true).onChange(async value => {
				this.plugin.settings.lookupCited = value;
				await this.plugin.saveSettings();
			}));
	}
}

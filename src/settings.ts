import { App, PluginSettingTab, Setting } from 'obsidian';
import type Papedian from './main';

export interface PapedianSettings {
	crossrefEnabled: boolean;
}

export const DEFAULT_SETTINGS: PapedianSettings = {
	crossrefEnabled: false,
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

		new Setting(containerEl)
			.setName('Crossref から書誌情報を取得')
			.setDesc('書誌情報や参考文献を取得するときに論文の DOI を Crossref に送信します。PDF の解析と貼り付け入力は端末内で行います。')
			.addToggle(toggle =>
				toggle
					.setValue(this.plugin.settings.crossrefEnabled === true)
					.onChange(async (value) => {
						this.plugin.settings.crossrefEnabled = value;
						await this.plugin.saveSettings();
					}),
			);
	}
}

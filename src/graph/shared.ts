import { Notice, Setting } from 'obsidian';
import type { GraphFiles } from './files';
import type { GraphSnapshot } from './history';
export { sharedOptions } from './options';

// Keep existing shared/ sync setups accessible from the graph library.
export function sharedControls(parent: HTMLElement, files: GraphFiles, entry: GraphSnapshot,
	restore: (entry: GraphSnapshot) => Promise<void>) {
	const section = parent.createEl('details');
	section.createEl('summary', { text: '共有フォルダを使う' });
	new Setting(section).setName('共有設定').setDesc('共有フォルダ（shared/）だけを同期している端末と設定をやり取りできます。')
		.addButton(b => b.setButtonText('共有用に保存').onClick(async () => {
			try {
				await files.save('shared', { ...entry, time: Date.now() });
				new Notice('共有設定を新しいファイルに保存しました。');
			} catch (error) { new Notice(String(error)); }
		}))
		.addButton(b => b.setButtonText('最新の共有設定を呼び出す').onClick(async () => {
			try {
				const [preset] = await files.read('shared');
				if (!preset) throw new Error('共有設定がありません。保存した端末から同期してください。');
				await restore(preset);
			} catch (error) { new Notice(String(error)); }
		}));
}

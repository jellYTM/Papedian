import { WorkForm } from '../work-form';
import { Notice, Setting } from 'obsidian';
import { PagedList } from '../paged-list';
import { retiredRefs, RetiredRef, trashRetiredRefs } from './cleanup';

export class CleanupModal extends WorkForm {
	private closed = false;

	async onOpen() {
		this.titleEl.setText('孤立した(ref)ファイルを確認・整理');
		this.contentEl.setText('引用元とメモを確認しています…');
		try {
			const rows = await retiredRefs(this.app, undefined, () => !this.closed);
			if (this.closed) return;
			if (!rows.length) {
				this.contentEl.setText('整理できる引用ノートはありません。');
				return;
			}
			this.contentEl.setText('リンク元と本文メモがない引用ノート ' + rows.length + ' 件を確認してください。');
			const selected = new Set(rows.filter(row => row.target));
			const list = new PagedList(this.contentEl.createDiv(), 20, (el, row: RetiredRef) => {
				new Setting(el).setName(row.file.path).setDesc(row.key + ' → ' + (row.target?.path ?? '引用元・移行先なし（要確認）'))
					.addToggle(toggle => toggle.setValue(selected.has(row)).onChange(on => {
						if (on) selected.add(row);
						else selected.delete(row);
					}));
			});
			list.set(rows);
			new Setting(this.contentEl).addButton(b => b.setButtonText('選択した引用ノートをゴミ箱へ移動').onClick(async () => {
				b.buttonEl.disabled = true;
				try {
					const count = await trashRetiredRefs(this.app, [...selected], () => !this.closed);
					new Notice('引用ノート ' + count + ' 件を保管庫のゴミ箱に移動しました。');
					this.close();
				} catch (error) { new Notice(String(error)); b.buttonEl.disabled = false; }
			}));
		} catch (error) { if (!this.closed) this.contentEl.setText(String(error)); }
	}

	onClose() { this.closed = true; this.contentEl?.empty(); }
}

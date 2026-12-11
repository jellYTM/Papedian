import { Modal, Notice, Setting } from 'obsidian';
import { PagedList } from '../paged-list';
import { inspectCitationLinks, repairCitationLinks } from './audit';

export class CitationAuditModal extends Modal {
	private closed = false;
	async onOpen() {
		this.titleEl.setText('引用リンクと DOI を確認・修復');
		this.contentEl.setText('引用行とノートの DOI を照合しています…');
		try {
			const findings = await inspectCitationLinks(this.app);
			if (this.closed) return;
			const changes = findings.filter(row => row.replacement);
			this.contentEl.setText('修復候補 ' + changes.length + ' 件、要確認 ' + (findings.length - changes.length) + ' 件');
			if (!findings.length) return;
			const selected = new Set(changes);
			const list = new PagedList(this.contentEl.createDiv(), 20, (el, row: typeof findings[number]) => {
				const setting = new Setting(el).setName(row.source.path + '  ·  ' + row.doi)
					.setDesc(row.from + ' → ' + (row.to ?? row.reason ?? '要確認'));
				if (row.replacement) setting.addToggle(t => t.setValue(selected.has(row)).onChange(on => {
					if (on) selected.add(row);
					else selected.delete(row);
				}));
			});
			list.set(findings);
			if (changes.length) new Setting(this.contentEl).addButton(b => b.setButtonText('選択したリンクを修復').setCta().onClick(async () => {
				const approved = [...selected];
				b.buttonEl.disabled = true;
				try {
					const count = await repairCitationLinks(this.app, approved, () => !this.closed);
					new Notice('引用リンクを ' + count + ' 件修復しました。' +
						(count < approved.length ? '変更された行は再度確認してください。' : ''));
					this.close();
				} catch (error) { new Notice(String(error)); b.buttonEl.disabled = false; }
			}));
		} catch (error) { if (!this.closed) this.contentEl.setText(String(error)); }
	}
	onClose() { this.closed = true; this.contentEl.empty(); }
}

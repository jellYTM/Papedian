import { WorkForm } from '../work-form';
import { Notice, Setting } from 'obsidian';
import { PagedList } from '../paged-list';
import { applyMatch, findMatches, MatchGroup } from './match';
import type { PaperInfo } from './similarity';

function details(paper: PaperInfo) {
	return [paper.author, paper.year, paper.journal, paper.doi].filter(Boolean).join(' · ');
}

export class MatchModal extends WorkForm {
	private closed = false;
	private groups: MatchGroup[] = [];
	private index = 0;
	private busy = false;

	async onOpen() {
		this.titleEl.setText('DOI のない引用を保管庫内の論文と照合');
		this.contentEl.setText('書誌情報を照合しています…');
		try {
			const all = await findMatches(this.app, () => !this.closed);
			if (this.closed) return;
			this.groups = all.filter(group => group.options.length);
			this.contentEl.empty();
			this.contentEl.createEl('p', { text: '候補あり ' + this.groups.length + ' 件、候補なし ' + (all.length - this.groups.length) + ' 件' });
			if (this.groups.length) this.draw(this.contentEl.createDiv());
		} catch (error) { if (!this.closed) this.contentEl.setText(String(error)); }
	}

	private draw(el: HTMLElement) {
		el.empty();
		const group = this.groups[this.index];
		if (!group) { el.setText('確認が終わりました。保留した引用は次回も検索できます。'); return; }
		const { ref, rows, options } = group;
		new Setting(el).setName('引用 ' + (this.index + 1) + ' / ' + this.groups.length)
			.addButton(b => {
				b.buttonEl.disabled = !this.index;
				b.setButtonText('前へ').onClick(() => {
					if (!this.busy) { this.index--; this.draw(el); }
				});
			})
			.addButton(b => b.setButtonText('保留して次へ').onClick(() => {
				if (!this.busy) { this.index++; this.draw(el); }
			}));
		el.createEl('p', { text: ref.citation });
		el.createEl('small', { text: [ref.file.path, details(ref)].filter(Boolean).join(' · ') });
		const selected = new Set(rows);
		const sources = el.createEl('details');
		const summary = sources.createEl('summary');
		const update = () => summary.setText('付け替える引用元 ' + selected.size + ' / ' + rows.length + ' 件');
		update();
		sources.open = rows.length > 1;
		new PagedList(sources.createDiv(), 8, (parent, row: typeof rows[number]) => {
			new Setting(parent).setName(row.source.path).addToggle(t => t.setValue(selected.has(row)).onChange(on => {
				if (on) selected.add(row);
				else selected.delete(row);
				update();
			}));
		}).set(rows);
		el.createEl('h4', { text: '候補 ' + options.length + ' 件' });
		new PagedList(el.createDiv(), 4, (parent, option: typeof options[number]) => {
			const target = option.candidate;
			parent.createEl('strong', { text: target.title });
			parent.createEl('div', { text: details(target) });
			new Setting(parent).setName(option.reasons.join('、')).setDesc(target.file.path)
				.addButton(b => b.setButtonText('この論文に接続').onClick(async () => {
					if (this.busy) return;
					if (!selected.size) { new Notice('引用元を選んでください。'); return; }
					this.busy = true;
					const approved = [...selected];
					try {
						const count = await applyMatch(this.app, group, target, approved, () => !this.closed);
						new Notice(count + ' 件を接続しました。' + (count < approved.length ? '変更された行は再検索してください。' : ''));
						if (!this.closed) {
							this.groups.splice(this.index, 1);
							this.draw(el);
						}
					} catch (error) { new Notice(String(error)); }
					finally { this.busy = false; }
				}));
		}).set(options);
	}

	onClose() { this.closed = true; this.contentEl?.empty(); }
}

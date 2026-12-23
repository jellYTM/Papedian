import { WorkForm } from '../work-form';
import { App, Notice, Setting, TextComponent } from 'obsidian';
import { paperYears, YearGroup, yearPalette, YearRange } from './year-colors';

export class YearColorModal extends WorkForm {
	constructor(app: App, private initial: YearRange | undefined,
		private apply: (groups: YearGroup[], range: YearRange) => Promise<void>) { super(app); }

	onOpen() {
		this.titleEl.setText('標準グラフを出版年で色分け');
		const years = paperYears(this.app);
		const first = years[0];
		const last = years[years.length - 1];
		if (first === undefined || last === undefined) {
			this.contentEl.setText('4桁の出版年（year）が記入された論文がありません。');
			return;
		}
		this.contentEl.createEl('p', {
			text: `登録済みの出版年は ${first}〜${last} 年です。範囲内の論文を古い年から青→赤で塗ります。範囲外の論文には色を付けません。`,
		});
		let from: TextComponent | undefined;
		let to: TextComponent | undefined;
		new Setting(this.contentEl).setName('開始年').addText(t => {
			from = t.setPlaceholder(String(first)).setValue(String(this.initial?.from ?? first));
		});
		new Setting(this.contentEl).setName('終了年').addText(t => {
			to = t.setPlaceholder(String(last)).setValue(String(this.initial?.to ?? last));
		});
		new Setting(this.contentEl)
			.addButton(b => b.setButtonText('全期間').onClick(() => {
				from?.setValue(String(first));
				to?.setValue(String(last));
			}))
			.addButton(b => b.setButtonText('グラフに反映').setCta().onClick(async () => {
				const start = from?.getValue().trim() ?? '';
				const end = to?.getValue().trim() ?? '';
				if (!/^[1-9]\d{3}$/.test(start) || !/^[1-9]\d{3}$/.test(end)) {
					new Notice('開始年と終了年を4桁の数字で入力してください。');
					return;
				}
				const range = { from: Number(start), to: Number(end) };
				if (range.from > range.to) {
					new Notice('開始年は終了年以前にしてください。');
					return;
				}
				b.buttonEl.disabled = true;
				try {
					const palette = yearPalette(this.app, range);
					await this.apply(palette.groups, range);
					new Notice(`${range.from}〜${range.to} 年の論文に、出版年 ${palette.groups.length} 種類の色を付けました。`);
					this.close();
				} catch (error) {
					new Notice(String(error));
					b.buttonEl.disabled = false;
				}
			}));
	}

	onClose() { this.contentEl?.empty(); }
}

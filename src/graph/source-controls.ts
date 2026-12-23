import { Setting } from 'obsidian';
import type { ClusterConfig } from './topics';
import { type ClusterSource, minimumPapers } from './cluster-source';

export function sourceControls(el: HTMLElement, c: ClusterConfig, render: () => void) {
	new Setting(el).setName('分類方法').addDropdown(d => d.addOptions({
		mixed: '著者とタグ', author: '著者', topics: 'タグ',
	}).setValue(c.source ?? 'topics').onChange(value => {
		c.source = value as ClusterSource;
		render();
	}));
	new Setting(el).setName('ラベルの表示上限').setDesc('画面内のメタノート数で順位を決めます。引用先ノートは集計に含めません。')
		.addText(t => {
			t.inputEl.type = 'number';
			t.inputEl.min = '1';
			t.inputEl.max = '100';
			t.setValue(String(c.labelLimit ?? 8)).onChange(v => { c.labelLimit = Number(v); });
		});
	new Setting(el).setName('最少論文数').setDesc('2 にすると、画面内で1本にしか登場しない項目を除外します。')
		.addText(t => {
			t.inputEl.type = 'number';
			t.inputEl.min = '1';
			t.setValue(String(minimumPapers(c))).onChange(v => { c.minPapers = Number(v); });
		});
	new Setting(el).setName('分類ごとにノードを色分け')
		.setDesc('出版年・著者・所蔵状況の色分けと併用すると、クラスタ色は外周に表示します。引用先ノートも対象です。')
		.addToggle(t => t.setValue(!!c.colorNodes).onChange(value => { c.colorNodes = value; }));
}

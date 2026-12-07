import { App, Modal, Notice, Setting } from 'obsidian';
import { graphPapers, hueColor, paperQuery, YearGroup } from './year-colors';

export function paperAuthors(app: App) {
	const spellings = new Map<string, string>();
	return graphPapers(app).map(file => {
		const props = app.metadataCache.getFileCache(file)?.frontmatter ?? {};
		const raw: unknown = Object.entries(props).find(([key]) => key.toLowerCase() === 'author')?.[1];
		return (Array.isArray(raw) ? raw : [raw]).filter((name): name is string => typeof name === 'string' && !!name.trim()).map(name => {
			const trimmed = name.trim();
			const key = trimmed.toLowerCase();
			const existing = spellings.get(key);
			if (existing) return existing;
			spellings.set(key, trimmed);
			return trimmed;
		});
	});
}

function authorQuery(name: string) {
	const literal = name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
	return '[author:/^' + literal + '$/]';
}

export function authorPalette(papers: string[][], colors: Map<string, number>): YearGroup[] {
	const combinations = new Map<string, string[]>();
	const selected = [...colors.keys()];
	for (const authors of papers) {
		const names = selected.filter(name => authors.includes(name));
		if (names.length) combinations.set(JSON.stringify(names), names);
	}
	return [...combinations.values()].sort((a, b) => b.length - a.length).map(names => {
		const values = names.map(name => colors.get(name)!);
		const channel = (shift: number) => Math.round(values.reduce((sum, rgb) => sum + ((rgb >> shift) & 255), 0) / values.length);
		const query = selected.map(name => (names.includes(name) ? '' : '-') + authorQuery(name)).join(' ');
		return { query: paperQuery + ' ' + query, color: { a: 1, rgb: channel(16) * 65536 + channel(8) * 256 + channel(0) } };
	});
}

export class AuthorColorModal extends Modal {
	constructor(app: App, private apply: (groups: YearGroup[]) => Promise<void>) { super(app); }

	onOpen() {
		this.titleEl.setText('標準グラフを著者で色分け');
		const papers = paperAuthors(this.app);
		const names = [...new Set(papers.flat())].sort((a,b) => a.localeCompare(b));
		if (!names.length) { this.contentEl.setText('著者が登録された論文がありません。'); return; }
		const colors = new Map<string, number>();
		this.contentEl.createEl('p', { text: '著者を選んで色を指定してください。共著論文には選んだ著者の平均色を使います。' });
		const entries = new Map<string, HTMLElement>();
		new Setting(this.contentEl).setName('著者を検索').addText(t => t.onChange(value => {
			for (const [name, el] of entries) el.toggle(name.toLowerCase().includes(value.trim().toLowerCase()));
		}));
		const rows = this.contentEl.createDiv({ cls: 'papedian-author-options' });
		const defaults = ['#0072b2', '#d55e00', '#009e73', '#cc79a7', '#e6ab02', '#7856aa'];
		let next = 0;
		for (const name of names) {
			const setting = new Setting(rows).setName(name);
			entries.set(name, setting.settingEl);
			const picker = setting.controlEl.createEl('input', { type: 'color', attr: { 'aria-label': name + ' の色' } });
			picker.disabled = true;
			picker.addEventListener('input', () => colors.set(name, parseInt(picker.value.slice(1), 16)));
			setting.addToggle(t => t.onChange(on => {
				picker.disabled = !on;
				if (on) {
					picker.value = defaults[next] ?? '#' + hueColor((next * 137.508) % 360).toString(16).padStart(6, '0');
					next++;
					colors.set(name, parseInt(picker.value.slice(1), 16));
				} else colors.delete(name);
			}));
		}
		new Setting(this.contentEl).addButton(b => b.setButtonText('グラフに反映').setCta().onClick(async () => {
			if (!colors.size) { new Notice('著者を選んでください。'); return; }
			b.buttonEl.disabled = true;
			try { await this.apply(authorPalette(papers, colors)); this.close(); }
			catch (error) { new Notice(String(error)); b.buttonEl.disabled = false; }
		}));
	}
}

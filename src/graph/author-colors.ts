import { WorkForm } from '../work-form';
import { App, Notice, Setting } from 'obsidian';
import { PagedList } from '../paged-list';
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
	const order = new Map([...colors.keys()].map((name, i) => [name, i]));
	for (const authors of papers) {
		const names = [...new Set(authors.filter(name => colors.has(name)))].sort((a,b) => order.get(a)! - order.get(b)!);
		if (names.length) combinations.set(JSON.stringify(names), names);
	}
	return [...combinations.values()].sort((a, b) => b.length - a.length).map(names => {
		const values = names.map(name => colors.get(name)!);
		const channel = (shift: number) => Math.round(values.reduce((sum, rgb) => sum + ((rgb >> shift) & 255), 0) / values.length);
		// The graph uses the first matching group. More specific coauthor groups come first.
		const query = names.map(authorQuery).join(' ');
		return { query: paperQuery + ' ' + query, color: { a: 1, rgb: channel(16) * 65536 + channel(8) * 256 + channel(0) } };
	});
}

export class AuthorColorModal extends WorkForm {
	onClose() { this.contentEl?.empty(); }
	constructor(app: App, private apply: (groups: YearGroup[]) => Promise<void>) { super(app); }

	onOpen() {
		this.titleEl.setText('標準グラフを著者で色分け');
		const papers = paperAuthors(this.app);
		const names = [...new Set(papers.flat())].sort((a,b) => a.localeCompare(b));
		if (!names.length) { this.contentEl.setText('著者が登録された論文がありません。'); return; }
		const colors = new Map<string, number>();
		this.contentEl.createEl('p', { text: '著者を選んで色を指定してください。共著論文には選んだ著者の平均色を使います。' });
		const search = new Setting(this.contentEl).setName('著者を検索');
		const rows = this.contentEl.createDiv({ cls: 'papedian-author-options' });
		const selected = this.contentEl.createDiv();
		const defaults = ['#0072b2', '#d55e00', '#009e73', '#cc79a7', '#e6ab02', '#7856aa'];
		let next = 0;
		const index = names.map(name => ({ name, search: name.toLowerCase() }));
		let matches = index;
		const list = new PagedList(rows, 30, (parent, entry: typeof index[number]) => {
			const add = parent.createEl('button', { text: entry.name, cls: 'papedian-author-result' });
			add.disabled = colors.has(entry.name);
			add.onclick = () => {
				const color = defaults[next] ?? '#' + hueColor((next * 137.508) % 360).toString(16).padStart(6, '0');
				next++;
				colors.set(entry.name, parseInt(color.slice(1), 16));
				add.disabled = true;
				const setting = new Setting(selected).setName(entry.name);
				const picker = setting.controlEl.createEl('input', { type: 'color', attr: { 'aria-label': entry.name + ' の色' } });
				picker.value = color;
				picker.oninput = () => colors.set(entry.name, parseInt(picker.value.slice(1), 16));
				setting.addButton(b => b.setButtonText('解除').onClick(() => {
					colors.delete(entry.name);
					setting.settingEl.remove();
					list.set(matches, false);
				}));
			};
		});
		search.addText(t => t.onChange(value => {
			const query = value.trim().toLowerCase();
			matches = query ? index.filter(entry => entry.search.includes(query)) : index;
			list.set(matches);
		}));
		list.set(index);
		new Setting(this.contentEl).addButton(b => b.setButtonText('グラフに反映').setCta().onClick(async () => {
			if (!colors.size) { new Notice('著者を選んでください。'); return; }
			b.buttonEl.disabled = true;
			try { await this.apply(authorPalette(papers, colors)); this.close(); }
			catch (error) { new Notice(String(error)); b.buttonEl.disabled = false; }
		}));
	}
}

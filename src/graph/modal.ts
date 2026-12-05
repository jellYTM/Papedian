import { App, Modal, Setting } from 'obsidian';
import { Paper, readGraph } from './model';

const palette = ['#0072b2', '#d55e00', '#009e73', '#cc79a7', '#e6ab02', '#7856aa', '#56b4e9', '#925432'];

function authorColor(index: number) {
	return palette[index] ?? `hsl(${(index * 137.508) % 360} 60% 48%)`;
}

function dot(parent: HTMLElement, color: string) {
	parent.createSpan({ cls: 'papedian-dot' }).setCssProps({ '--paper-color': color });
}

export class GraphModal extends Modal {
	private papers = new Map<string, Paper>();
	private colors = new Map<string, string>();
	private authorNames: string[] = [];
	private focus: string;
	private mode = 'authors';
	private closed = false;
	private earliest = Infinity;
	private latest = -Infinity;

	constructor(app: App) {
		super(app);
		this.focus = app.workspace.getActiveFile()?.path ?? '';
	}

	async onOpen() {
		this.modalEl.addClass('papedian-graph');
		this.titleEl.setText('論文の引用グラフ');
		this.contentEl.setText('引用を読み込んでいます…');
		try {
			this.papers = await readGraph(this.app);
			if (this.closed) return;
			const names = new Set<string>();
			for (const p of this.papers.values()) {
				for (const a of p.authors) names.add(a);
				if (p.year !== undefined) {
					this.earliest = Math.min(this.earliest, p.year);
					this.latest = Math.max(this.latest, p.year);
				}
			}
			this.authorNames = [...names].sort((a,b) => a.localeCompare(b));
			if (!this.papers.has(this.focus)) this.focus = this.papers.keys().next().value ?? '';
			this.render();
		} catch (err) {
			if (!this.closed) this.contentEl.setText('引用を読み込めませんでした。' + String(err));
		}
	}

	onClose() { this.closed = true; this.contentEl.empty(); }

	private render() {
		const el = this.contentEl;
		el.empty();
		const center = this.papers.get(this.focus);
		if (!center) { el.setText('01_meta に論文のメタノートがありません。'); return; }
		new Setting(el).setName('中心の論文').addDropdown(d => {
			for (const p of this.papers.values()) d.addOption(p.id, p.title);
			d.selectEl.setAttribute('aria-label', '中心の論文');
			d.setValue(this.focus).onChange(id => { this.focus = id; this.render(); });
		});
		new Setting(el).setName('色分け').addDropdown(d => d.addOption('authors', '著者別').addOption('year', '出版年別')
			.setValue(this.mode).onChange(mode => { this.mode = mode; this.render(); }));
		if (this.mode === 'authors') {
			const details = el.createEl('details');
			details.createEl('summary', { text: `著者を選択（${this.colors.size}人）` });
			const choices = details.createDiv({ cls: 'papedian-authors' });
			if (!this.authorNames.length) choices.setText('著者情報がありません。');
			for (const author of this.authorNames) {
				const label = choices.createEl('label');
				const input = label.createEl('input', { type: 'checkbox' });
				input.checked = this.colors.has(author);
				label.createSpan({ text: author });
				input.addEventListener('change', () => {
					if (input.checked) {
						let i = 0;
						const used = new Set(this.colors.values());
						while (used.has(authorColor(i))) i++;
						this.colors.set(author, authorColor(i));
					} else this.colors.delete(author);
					details.querySelector('summary')?.setText(`著者を選択（${this.colors.size}人）`);
					this.draw(graph, center);
				});
			}
		} else if (this.earliest <= this.latest) {
			const legend = el.createDiv({ cls: 'papedian-key' });
			for (const date of new Set([this.earliest, this.latest, undefined])) {
				dot(legend, this.heat(date));
				legend.createSpan({ text: date ? String(date) + '年' : '年不明' });
			}
		}
		const graph = el.createDiv({ cls: 'papedian-map' });
		this.draw(graph, center);
	}

	private heat(date?: number) {
		if (date === undefined) return 'var(--text-faint)';
		const t = this.latest === this.earliest ? 0.5 : (date - this.earliest) / (this.latest - this.earliest);
		return `hsl(${Math.round(215 + 150 * t) % 360} 72% 52%)`;
	}

	private draw(graph: HTMLElement, center: Paper) {
		graph.empty();
		const column = (heading: string) => {
			const col = graph.createDiv({ cls: 'papedian-column' });
			col.createEl('h3', { text: heading });
			return col;
		};
		const neighbors = (heading: string, ids: Set<string>, incoming: boolean) => {
			const col = column(heading);
			if (!ids.size) col.createSpan({ text: 'なし' });
			for (const id of ids) {
				const row = col.createDiv({ cls: 'papedian-edge' });
				if (!incoming) row.createSpan({ text: '→' });
				this.card(row, this.papers.get(id)!, true);
				if (incoming) row.createSpan({ text: '→' });
			}
		};
		neighbors('この論文を引用した論文', center.citedBy, true);
		this.card(column('中心の論文'), center, false);
		neighbors('この論文が引用した文献', center.cites, false);
	}

	private card(parent: HTMLElement, p: Paper, navigate: boolean) {
		const card = navigate ? parent.createEl('button') : parent.createDiv();
		card.addClass('papedian-node');
		if (navigate) card.addEventListener('click', () => { this.focus = p.id; this.render(); });
		card.createSpan({ text: p.title });
		if (this.mode === 'year') {
			const color = this.heat(p.year);
			card.setCssProps({ '--paper-color': color });
			card.addClass('papedian-year');
			card.createEl('small', { text: p.year ? String(p.year) + '年' : '年不明' });
		} else {
			for (const author of p.authors) {
				const color = this.colors.get(author);
				if (!color) continue;
				const tag = card.createSpan({ cls: 'papedian-key' });
				dot(tag, color);
				tag.createSpan({ text: author });
			}
		}
	}
}

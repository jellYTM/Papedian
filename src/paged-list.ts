// Keep the number of live controls bounded even for very large vaults.
export class PagedList<T> {
	private items: T[] = [];
	private page = 0;
	private body: HTMLElement;
	private nav: HTMLElement;
	private previous: HTMLButtonElement;
	private range: HTMLElement;
	private next: HTMLButtonElement;

	constructor(parent: HTMLElement, private size: number, private row: (parent: HTMLElement, item: T) => void) {
		this.body = parent.createDiv();
		this.nav = parent.createDiv({ cls: 'papedian-pagination' });
		this.previous = this.nav.createEl('button', { text: '前へ' });
		this.range = this.nav.createSpan();
		this.next = this.nav.createEl('button', { text: '次へ' });
		this.previous.onclick = () => { this.page--; this.draw(); };
		this.next.onclick = () => { this.page++; this.draw(); };
	}

	set(items: T[], reset = true) {
		this.items = items;
		if (reset) this.page = 0;
		this.draw();
	}

	private draw() {
		const last = Math.max(0, Math.ceil(this.items.length / this.size) - 1);
		this.page = Math.max(0, Math.min(last, this.page));
		const start = this.page * this.size;
		this.body.empty();
		for (const item of this.items.slice(start, start + this.size)) this.row(this.body, item);
		if (!this.items.length) this.body.createEl('p', { text: '該当する項目はありません。' });
		this.nav.hidden = last === 0;
		this.previous.disabled = this.page === 0;
		this.next.disabled = this.page === last;
		this.range.setText(`${this.page + 1} / ${last + 1}`);
	}
}

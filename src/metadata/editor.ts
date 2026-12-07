import { Setting } from 'obsidian';
import type { PaperMetadata } from './crossref';
import { fieldIsEmpty } from './note';

const labels = { title: 'タイトル', author: '著者（1行1名）', year: '出版年', journal: '掲載誌' };
type Field = keyof typeof labels;

export interface Correction {
	field: Field;
	before: Record<string, unknown>;
	value: string | string[] | number | null;
}

export function fieldEntries(props: Record<string, unknown>, field: Field) {
	return Object.fromEntries(Object.entries(props).filter(([key]) => key.toLowerCase() === field));
}

function display(value: unknown): string {
	if (Array.isArray(value)) return value.map(display).join('\n');
	return typeof value === 'number' || typeof value === 'string' ? String(value) : '';
}

export class MetadataEditor {
	private changes = new Map<Field, string>();

	constructor(private properties: Record<string, unknown>, private work: PaperMetadata) {}

	render(parent: HTMLElement) {
		for (const field of Object.keys(labels) as Field[]) {
			const fetched = display(this.work[field]);
			const existing = Object.values(fieldEntries(this.properties, field)).find(value => display(value).trim());
			const initial = fieldIsEmpty(this.properties, field) ? fetched : display(existing);
			const setting = new Setting(parent).setName(labels[field]);
			if (fetched && fetched !== initial) setting.setDesc('Crossref：' + fetched);
			const change = (value: string) => {
				if (value.trim() === initial.trim()) this.changes.delete(field);
				else this.changes.set(field, value.trim());
			};
			if (field === 'author') setting.addTextArea(input => input.setValue(initial).onChange(change));
			else setting.addText(input => input.setValue(initial).onChange(change));
		}
	}

	review() {
		const work: PaperMetadata = { Doi: this.work.Doi };
		const corrections: Correction[] = [];
		for (const field of Object.keys(labels) as Field[]) {
			const text = this.changes.get(field);
			if (text === undefined) {
				if (fieldIsEmpty(this.properties, field)) Object.assign(work, { [field]: this.work[field] });
				continue;
			}
			if (field === 'year' && text && !/^[1-9]\d{3}$/.test(text)) throw new Error('出版年は4桁の数字で入力してください。');
			const value = field === 'author' ? text.split(/\r?\n/).map(name => name.trim()).filter(Boolean)
				: field === 'year' ? (text ? Number(text) : null) : text;
			// Clearing a proposed import leaves a currently empty property untouched.
			if (!text && fieldIsEmpty(this.properties, field)) continue;
			corrections.push({ field, before: fieldEntries(this.properties, field), value });
		}
		return { work, corrections };
	}
}

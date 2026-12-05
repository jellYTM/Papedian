import { findDois, normalizeDoi } from '../metadata/doi';

export interface Citation {
	number: string;
	text: string;
	doi?: string;
	title?: string;
	author?: string;
	year?: string;
}

function clean(value: unknown): string {
	return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

export function citationKey(ref: Citation): string {
	return ref.doi || 'text:' + ref.text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function crossrefCitations(value: unknown): Citation[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap((entry: unknown, i) => {
		if (!entry || typeof entry !== 'object') return [];
		const ref = entry as Record<string, unknown>;
		const title = clean(ref['article-title']) || clean(ref['volume-title']);
		const year = typeof ref.year === 'number' ? String(ref.year) : clean(ref.year);
		const structured = [ref.author, title, ref['journal-title'], year, ref.volume, ref['first-page']]
			.map(clean).filter(Boolean).join(', ');
		const text = clean(ref.unstructured) || structured;
		const doi = normalizeDoi(ref.DOI) ?? singleDoi(text);
		return text || doi ? [{ number: String(i + 1), text: text || doi || '', title, doi, author: clean(ref.author), year }] : [];
	});
}

function singleDoi(text: string) {
	const ids = findDois(text);
	return ids.length === 1 ? ids[0] : undefined;
}

export function pastedCitations(input: string): Citation[] {
	return input.split(/\r?\n/).flatMap((line, index) => {
		const raw = line.trim();
		if (!raw) return [];
		const columns = raw.match(/^\s*\[?(\d+)\]?\s*[|｜]\s*(.*?)\s*[|｜]\s*(.*?)\s*$/u);
		const numbered = raw.match(/^(?:\[(\d+)\]|(\d+)[.)、])\s*(.+)$/u);
		const number = columns?.[1] ?? numbered?.[1] ?? numbered?.[2] ?? String(index + 1);
		const text = columns?.[2] || numbered?.[3] || raw;
		const doi = normalizeDoi(columns?.[3]) ?? singleDoi(text);
		return [{ number, text: clean(text), doi }];
	});
}

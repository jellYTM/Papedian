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

/** Accept title/DOI pairs, legacy numbered rows, or a citation without a DOI. */
export function pastedCitations(input: string, offset = 0): Citation[] {
	const refs: Citation[] = [];
	for (const [i, line] of input.split(/\r?\n/).entries()) {
		const raw = line.trim();
		if (!raw) continue;
		const columns = raw.split(/[|｜\t]/).map(part => part.trim());
		let number = String(offset + refs.length + 1);
		if (columns.length === 3 && /^\[?\d+\]?$/.test(columns[0]!)) {
			number = columns.shift()!.replace(/\D/g, '');
		}
		const numbered = columns.length === 1 && raw.match(/^(?:\[(\d+)\]|(\d+)[.)、])\s*(.+)$/u);
		if (numbered) number = numbered[1] ?? numbered[2]!;
		const text = clean(numbered ? numbered[3] : columns[0]);
		const doi = columns[1] ? normalizeDoi(columns[1]) : singleDoi(text);
		if (!text || columns.length > 2 || (columns[1] && !doi)) {
			throw new Error(`${i + 1} 行目の論文名と DOI を確認してください。`);
		}
		refs.push({ number, text, doi });
	}
	return refs;
}

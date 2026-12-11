// A stored DOI is a single identifier. Keep suffix punctuation as entered,
// including balanced parentheses and the angle brackets found in older DOIs.
export function normalizeDoi(value: unknown): string | undefined {
	if (typeof value !== 'string') return;
	// Some publishers deposit references with typographic hyphens (U+2010 etc.).
	// DOIs registered with Crossref use the ASCII hyphen-minus.
	let id = value.trim().replace(/^doi\s*:\s*/i, '');
	if (/^https?:\/\/(?:dx\.)?doi\.org\//i.test(id)) {
		try {
			id = decodeURIComponent(new URL(id).pathname.slice(1));
		} catch {
			return;
		}
	}
	id = id.replace(/[‐-―−﹘﹣－]/g, '-');
	return /^10\.\d{4,9}\/[^\s\p{Cc}]+$/iu.test(id) ? id.toLowerCase() : undefined;
}

export function findDois(text: string): string[] {
	const result = new Set<string>();
	for (const match of text.matchAll(/(?:https?:\/\/(?:dx\.)?doi\.org\/)?10\.\d{4,9}\s*\/\s*[^\s"'\u2018\u2019\u201c\u201d]+/giu)) {
		let id = match[0].replace(/\s/g, '').replace(/[.,;:，。；]+$/u, '');
		for (const [open, close] of [['(', ')'], ['[', ']'], ['<', '>']] as const) {
			while (id.endsWith(close) && id.split(close).length > id.split(open).length) id = id.slice(0, -1);
		}
		const normalized = normalizeDoi(id);
		if (normalized) result.add(normalized);
	}
	return [...result];
}

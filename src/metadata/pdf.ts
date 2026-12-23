import { App, loadPdfJs, parseLinktext, TFile, TFolder } from 'obsidian';
import { findDois, normalizeDoi } from './doi';

interface PdfDocument {
	getMetadata(): Promise<{
		info?: { Custom?: Record<string, unknown>; Subject?: string };
		metadata?: { get(key: string): unknown } | null;
	}>;
	getPage(page: number): Promise<{
		getTextContent(): Promise<{ items: { str?: string; hasEOL?: boolean }[] }>;
	}>;
}

interface PdfLibrary {
	getDocument(options: { data: Uint8Array; isEvalSupported: false }): {
		promise: Promise<PdfDocument>;
		destroy(): Promise<void>;
	};
}

export function sourcePdf(app: App, note: TFile, content: string): TFile | undefined {
	const lines = content.split(/\r?\n/);
	const heading = lines.findIndex(line => /^# Links\s*$/i.test(line));
	const end = lines.findIndex((line, i) => i > heading && /^#\s/.test(line));
	const start = heading < 0 ? 0 : heading + 1;
	const sourceLine = lines.findIndex((line, i) => i >= start && (heading < 0 || end < 0 || i < end) && /^\s*-\s+Source:/i.test(line));
	const value = lines[sourceLine]?.replace(/^\s*-\s+Source:\s*/i, '').trim();
	if (value && value !== '[[]]') {
		const wiki = value.match(/^!?\[\[([^|\]]+)(?:\|[^\]]*)?\]\]$/);
		// Only trust a cached link if its original text still matches the source line.
		const cached = app.metadataCache.getFileCache(note)?.links?.find(item =>
			item.position.start.line === sourceLine && item.original === value);
		const target = wiki?.[1] ?? cached?.link;
		if (!target) return;
		const path = parseLinktext(target).path;
		if (!path.includes('/') && app.vault.getFiles().filter(f => f.name.toLowerCase() === path.toLowerCase()).length > 1) return;
		const source = path.startsWith('02_assets/') ? app.vault.getAbstractFileByPath(path)
			: app.metadataCache.getFirstLinkpathDest(path, note.path);
		return source instanceof TFile && source.extension.toLowerCase() === 'pdf' ? source : undefined;
	}
	const basename = note.basename.replace(/^\(meta\)/, '');
	const folder = app.vault.getAbstractFileByPath(`02_assets/${basename}`);
	if (folder instanceof TFolder) {
		return folder.children.find((item): item is TFile =>
			item instanceof TFile && item.basename === basename && item.extension.toLowerCase() === 'pdf');
	}
	return undefined;
}

export async function pdfDois(app: App, file: TFile, identifiersOnly = false): Promise<string[]> {
	return extractPdfDois(await app.vault.readBinary(file), identifiersOnly);
}

export async function extractPdfDois(data: ArrayBuffer, identifiersOnly = false): Promise<string[]> {
	const lib = await loadPdfJs() as PdfLibrary;
	const task = lib.getDocument({ data: new Uint8Array(data), isEvalSupported: false });
	try {
		const pdf = await task.promise;
		const ids = new Set<string>();
		const metadata = await pdf.getMetadata().catch(() => undefined);
		const fields: unknown[] = ['prism:doi', 'dc:identifier', 'pdfx:doi'].map(key => metadata?.metadata?.get(key));
		for (const [key, value] of Object.entries(metadata?.info?.Custom ?? {})) {
			if (identifiersOnly ? /^(?:.*:)?(?:doi|identifier)$/i.test(key) : /doi|identifier/i.test(key)) fields.push(value);
		}
		if (identifiersOnly) {
			for (const field of fields.flat()) {
				const doi = normalizeDoi(field);
				if (doi) ids.add(doi);
			}
			return [...ids];
		}
		fields.push(metadata?.info?.Subject);
		for (const value of fields.flat()) {
			if (typeof value === 'string') for (const doi of findDois(value)) ids.add(doi);
		}
		try {
			const page = await pdf.getPage(1);
			const { items } = await page.getTextContent();
			const text = items.map(item => (item.str ?? '') + (item.hasEOL ? '\n' : ' ')).join('');
			const header = text.split(/^\s*(?:References|Bibliography|参考文献)\s*$/im)[0] ?? '';
			for (const doi of findDois(header)) ids.add(doi);
		} catch (error) {
			if (!ids.size) throw error;
		}
		return [...ids];
	} finally {
		await task.destroy();
	}
}

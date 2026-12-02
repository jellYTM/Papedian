import { App, loadPdfJs, parseLinktext, TFile, TFolder } from 'obsidian';
import { findDois } from './doi';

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
	const sourceLine = content.split(/\r?\n/).findIndex(line => /^\s*-\s+Source:\s*\S/i.test(line));
	const cached = app.metadataCache.getFileCache(note);
	const link = cached?.links?.find(item => item.position.start.line === sourceLine);
	if (link) {
		const source = app.metadataCache.getFirstLinkpathDest(parseLinktext(link.link).path, note.path);
		return source?.extension.toLowerCase() === 'pdf' ? source : undefined;
	}
	const basename = note.basename.replace(/^\(meta\)/, '');
	const folder = app.vault.getAbstractFileByPath(`02_assets/${basename}`);
	if (folder instanceof TFolder) {
		return folder.children.find((item): item is TFile =>
			item instanceof TFile && item.basename === basename && item.extension.toLowerCase() === 'pdf');
	}
	return undefined;
}

export async function pdfDois(app: App, file: TFile): Promise<string[]> {
	const lib = await loadPdfJs() as PdfLibrary;
	const task = lib.getDocument({ data: new Uint8Array(await app.vault.readBinary(file)), isEvalSupported: false });
	try {
		const pdf = await task.promise;
		const ids = new Set<string>();
		const metadata = await pdf.getMetadata().catch(() => undefined);
		const fields: unknown[] = ['prism:doi', 'dc:identifier', 'pdfx:doi'].map(key => metadata?.metadata?.get(key));
		for (const [key, value] of Object.entries(metadata?.info?.Custom ?? {})) {
			if (/doi|identifier/i.test(key)) fields.push(value);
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

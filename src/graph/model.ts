import type { App } from 'obsidian';
import { isMetaNote } from '../metadata/note';

export interface Paper {
	id: string;
	title: string;
	authors: string[];
	year?: number;
	cites: Set<string>;
	citedBy: Set<string>;
}

function name(value: unknown) {
	return typeof value === 'string' ? value.normalize('NFC').trim() : '';
}

function authors(value: unknown) {
	return [...new Set((Array.isArray(value) ? value : [value]).map(name).filter(Boolean))];
}

function year(value: unknown) {
	return (typeof value === 'number' || typeof value === 'string') && /^\d{4}$/.test(String(value).trim()) ? Number(value) : undefined;
}

function paper(id: string, title: string, by: unknown, date: unknown): Paper {
	return { id, title, authors: authors(by), year: year(date), cites: new Set(), citedBy: new Set() };
}

export async function readGraph(app: App) {
	const papers = new Map<string, Paper>();
	const files = app.vault.getMarkdownFiles().filter(isMetaNote);
	for (const file of files) {
		const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter ?? {};
		const props: Record<string, unknown> = Object.fromEntries(Object.entries(frontmatter).map(([key, value]) => [key.toLowerCase(), value]));
		papers.set(file.path, paper(file.path, name(props.title) || name(props.citation) || file.basename.replace(/^\(meta\)/, ''), props.author, props.year));
	}
	for (const file of files) {
		const cache = app.metadataCache.getFileCache(file);
		const headings = cache?.headings?.filter(h => h.level === 1) ?? [];
		const links = cache?.links ?? [];
		const source = papers.get(file.path)!;
		let lines: string[] | undefined;
		let h = -1;
		for (const link of links) {
			const line = link.position.start.line;
			while (headings[h + 1] && headings[h + 1]!.position.start.line <= line) h++;
			if (headings[h]?.heading.trim().toLowerCase() !== 'references') continue;
			const dest = app.metadataCache.getFirstLinkpathDest(link.link, file.path);
			let target = dest && papers.get(dest.path);
			if (!dest && link.link.startsWith('01_meta/(ref)')) {
				lines ??= (await app.vault.cachedRead(file)).split(/\r?\n/);
				const row = lines[line] ?? '';
				let info: Record<string, unknown> = {};
				const encoded = row.match(/<!-- papedian-bib (\S+) --> <!-- papedian-ref /)?.[1];
				if (encoded) {
					try {
						const data: unknown = JSON.parse(decodeURIComponent(encoded));
						if (data && typeof data === 'object') info = data as Record<string, unknown>;
					} catch { /* Older or user-edited reference. */ }
				}
				const label = name(link.displayText);
				target = papers.get(link.link) ?? paper(link.link, '', [], undefined);
				if (label && label !== link.link && (!target.title || /^10\.\d{4,9}\//.test(target.title))) target.title = label;
				
				if (!target.authors.length) target.authors = authors(info.author);
				target.year ??= year(info.year);
				papers.set(link.link, target);
			}
			if (target && target !== source) {
				source.cites.add(target.id);
				target.citedBy.add(source.id);
			}
		}
	}
	for (const node of papers.values()) {
		if (!node.title || /^(?:https?:\/\/(?:dx\.)?doi\.org\/)?10\.\d{4,9}\/\S+$/i.test(node.title)) {
			node.title = 'タイトル不明';
		}
	}
	return papers;
}

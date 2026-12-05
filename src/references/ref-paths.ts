import type { App } from 'obsidian';
import { storageStem } from '../paper-files';
import { isMetaNote } from '../metadata/note';
import { Citation, citationKey } from './citation';
import { referenceSection } from './section';

export const referenceWrites = new WeakSet<App>();
export const REF_PREFIX = '01_meta/(ref)';

function legacyPath(key: string) {
	let hash = 2166136261;
	for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
	const name = key.replace(/^text:/, '').replace(/[^\p{L}\p{N}.()-]+/gu, '_').slice(0, 75);
	return REF_PREFIX + name + '-' + (hash >>> 0).toString(16);
}

interface RefRow {
	key: string;
	path: string;
	label: string;
	link: string;
	legacy: boolean;
}

export function mapRefRows(content: string, visit: (line: string, row: RefRow) => string) {
	const { lines, eol, start, end } = referenceSection(content);
	if (start < 0) return content;
	let fence = '';
	for (let i = start; i < end; i++) {
		const line = lines[i]!;
		const delimiter = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
		if (delimiter) {
			if (!fence) fence = delimiter;
			else if (delimiter.startsWith(fence) && line.trim() === delimiter) fence = '';
			continue;
		}
		if (fence) continue;
		const match = line.match(/^- ［[^\r\n]*?］ (\[\[(01_meta\/\(ref\)[^|\]\r\n]+)(?:\|([^\]\r\n]*))?\]\]) · .*?<!-- papedian-ref (\S+) unresolved -->$/);
		if (!match) continue;
		const [, link, path, label, encoded] = match;
		if (!path || !encoded || !link) continue;
		let key: string;
		try { key = decodeURIComponent(encoded); } catch { continue; }
		const legacy = path === legacyPath(key);
		if (!legacy && !line.includes('<!-- papedian-path ' + encodeURIComponent(path) + ' -->')) continue;
		lines[i] = visit(line, { key, path, link, label: label ?? '', legacy });
	}
	return lines.join(eol);
}

export class ReferencePaths {
	private paths = new Map<string, string>();
	private used = new Set<string>();

	constructor(private app: App) {}

	async load(migrating = false) {
		for (const file of this.app.vault.getMarkdownFiles().filter(isMetaNote)) {
			// Read on explicit import/migration so a just-saved link is available
			// even when Obsidian has not indexed the previous source yet.
			mapRefRows(await this.app.vault.cachedRead(file), (line, row) => {
				this.used.add(row.path.normalize('NFC').toLowerCase());
				if ((!migrating || !row.legacy) && !this.paths.has(row.key)) this.paths.set(row.key, row.path);
				return line;
			});
		}
	}

	path(key: string, label: string) {
		const known = this.paths.get(key);
		if (known) return known;
		const base = REF_PREFIX + storageStem(label || key);
		let path = base;
		let n = 2;
		while (this.used.has(path.normalize('NFC').toLowerCase()) || this.app.vault.getAbstractFileByPath(path + '.md')) {
			path = base + ' (' + n++ + ')';
		}
		this.used.add(path.normalize('NFC').toLowerCase());
		this.paths.set(key, path);
		return path;
	}

	link(ref: Citation) {
		const label = (ref.title || ref.text).replace(/[[\]|<>\r\n]/g, ' ').trim();
		return '[[' + this.path(citationKey(ref), ref.title || ref.text) + (label ? '|' + label : '') + ']]';
	}
}

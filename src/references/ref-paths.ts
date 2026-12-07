import type { App } from 'obsidian';
import { normalizeDoi } from '../metadata/doi';
import { referenceSection } from './section';

/** The current form of a stored key: DOIs are re-normalized, text keys kept. */
export function refKey(key: string) {
	return key.startsWith('text:') ? key : normalizeDoi(key) ?? key;
}

const doiUrl = (doi: string) => encodeURIComponent(doi).replace('%2F', '/');

// Rewrite a row saved under an older DOI spelling: the marker, the DOI URL,
// and a label or citation that showed only the DOI. The link path is kept.
export function rekeyRefLine(line: string, row: RefRow) {
	const key = refKey(row.key);
	if (key === row.key) return line;
	return line.split(encodeURIComponent(row.key)).join(encodeURIComponent(key))
		.split(doiUrl(row.key)).join(doiUrl(key))
		.split(row.key).join(key);
}

export const referenceWrites = new WeakSet<App>();
export const REF_PREFIX = '01_meta/(ref)';

function legacyPath(key: string) {
	let hash = 2166136261;
	for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
	const name = key.replace(/^text:/, '').replace(/[^\p{L}\p{N}.()-]+/gu, '_').slice(0, 75);
	return REF_PREFIX + name + '-' + (hash >>> 0).toString(16);
}

export interface RefRow {
	key: string;
	path: string;
	label: string;
	link: string;
	legacy: boolean;
}

export function moveRefLink(line: string, row: RefRow, path: string) {
	const stamp = '<!-- papedian-path ' + encodeURIComponent(path) + ' --> ';
	return line.replace(/<!-- papedian-path \S+ --> /, '')
		.replace(row.link, () => row.link.replace(/^\[\[[^|\]]+/, () => '[[' + path))
		.replace(/<!-- papedian-(?:bib|ref) /, marker => stamp + marker);
}

type RenamedLink = (stamp: string, visible: string, key: string) => boolean;

function parseRefRow(line: string, renamed?: RenamedLink): RefRow | undefined {
	const match = line.match(/^- ［[^\r\n]*?］ (\[\[([^|\]\r\n]+)(?:\|([^\]\r\n]*))?\]\]) · .*?<!-- papedian-ref (\S+) unresolved -->$/);
	if (!match) return;
	const [, link, path, label, encoded] = match;
	if (!path || !encoded || !link) return;
	let key: string;
	try { key = decodeURIComponent(encoded); } catch { return; }
	const legacy = path === legacyPath(key);
	if (!legacy && !line.includes('<!-- papedian-path ' + encodeURIComponent(path) + ' -->')) {
		const encodedStamp = line.match(/<!-- papedian-path (\S+) -->/)?.[1];
		if (!renamed || !encodedStamp) return;
		let stamp: string;
		try { stamp = decodeURIComponent(encodedStamp); } catch { return; }
		if (!renamed(stamp, path, key)) return;
		return { key, path: stamp, link, label: label ?? '', legacy };
	}
	if (!/^(?:01_meta|03_refs|99_refs)\/\(ref\)/.test(path)) return;
	return { key, path, link, label: label ?? '', legacy };
}

export function mapRefRows(content: string, visit: (line: string, row: RefRow) => string, renamed?: RenamedLink) {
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
		const row = parseRefRow(line, renamed);
		if (row) lines[i] = visit(line, row);
	}
	return lines.join(eol);
}

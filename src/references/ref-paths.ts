import type { App } from 'obsidian';
import { normalizeDoi } from '../metadata/doi';
import { referenceSection } from './section';

/** The current form of a stored key: DOIs are re-normalized, text keys kept. */
export function refKey(key: string) {
	return key.startsWith('text:') ? key : normalizeDoi(key) ?? key;
}

export function conflictingDoi(line: string, key: string) {
	const url = line.match(/ · \[DOI\]\(<(https:\/\/doi\.org\/[^>]*)>\) <!-- papedian-/)?.[1];
	return !!url && normalizeDoi(url) !== refKey(key);
}

const doiUrl = (doi: string) => encodeURIComponent(doi).replace('%2F', '/');

// Rewrite a row saved under an older DOI spelling: the marker, the DOI URL,
// and a label or citation that showed only the DOI. The link path is kept.
export function rekeyRefLine(line: string, row: RefRow) {
	const key = refKey(row.key);
	if (key === row.key) return line;
	const oldMarker = '<!-- papedian-ref ' + encodeURIComponent(row.key) + ' unresolved -->';
	if (!line.endsWith(oldMarker)) return line;
	let updated = line.slice(0, -oldMarker.length) + '<!-- papedian-ref ' + encodeURIComponent(key) + ' unresolved -->';
	const oldUrl = ' · [DOI](<https://doi.org/' + doiUrl(row.key) + '>) ';
	if (row.legacy && !updated.includes('<!-- papedian-path ')) {
		updated = updated.replace(/<!-- papedian-(?:ref|bib) /, marker => '<!-- papedian-path ' + encodeURIComponent(row.path) + ' --> ' + marker);
	}
	const urlIndex = updated.lastIndexOf(oldUrl);
	if (urlIndex >= 0) updated = updated.slice(0, urlIndex) + ' · [DOI](<https://doi.org/' + doiUrl(key) + '>) ' + updated.slice(urlIndex + oldUrl.length);
	// The path may already have changed during materialization. Only edit the
	// alias or the entire citation when it consists solely of the old DOI.
	return updated.replace(/^(- ［[^\r\n]*?］ \[\[[^|\]\r\n]+)(?:\|([^\]\r\n]*))?(\]\] · )/,
		(_match: string, path: string, alias: string | undefined, end: string) => {
			return path + (alias === undefined ? '' : '|' + (alias === row.key ? key : alias)) + end;
		}).replace(/^(.*?\]\] · )(.*?)( · \[DOI\]\(<https:\/\/doi\.org\/)/,
			(match: string, prefix: string, citation: string, suffix: string) => citation === row.key ? prefix + key + suffix : match);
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

export function markdownRefLink(path: string, label: string, prefix: string) {
	const destination = (path + '.md').split('/').map(part => encodeURIComponent(part)
		.replaceAll('(', '%28').replaceAll(')', '%29')).join('/');
	const text = (label || path.split('/').pop()!).replace(/[\\[\]]/g, '\\$&');
	return '[' + text + '](<' + prefix + destination + '>)';
}

export function moveRefLink(line: string, row: RefRow, path: string) {
	const stamp = '<!-- papedian-path ' + encodeURIComponent(path) + ' --> ';
	const prefix = row.link.match(/\]\(<((?:\.\.\/)+)/)?.[1];
	const link = prefix ? markdownRefLink(path, row.label, prefix) : row.link.replace(/^\[\[[^|\]]+/, () => '[[' + path);
	return line.replace(/<!-- papedian-path \S+ --> /, '')
		.replace(row.link, () => link)
		.replace(/<!-- papedian-(?:bib|match|ref) /, marker => stamp + marker);
}

type RenamedLink = (stamp: string, visible: string, key: string) => boolean;

function parseRefRow(line: string, renamed?: RenamedLink): RefRow | undefined {
	const match = line.match(/^- ［[^\r\n]*?］ (\[\[([^|\]\r\n]+)(?:\|([^\]\r\n]*))?\]\]) · .*?<!-- papedian-ref (\S+) unresolved -->$/);
	if (!match) {
		const md = line.match(/^- ［[^\r\n]*?］ (\[((?:\\.|[^\]\\])*)\]\(<((?:\.\.\/)+)(99_refs\/[^>]+)\.md>\)) · .*?<!-- papedian-ref (\S+) unresolved -->$/);
		if (!md?.[1] || !md[3] || !md[4] || !md[5]) return;
		try {
			const path = decodeURIComponent(md[4]);
			const key = decodeURIComponent(md[5]);
			const label = (md[2] ?? '').replace(/\\([\\[\]])/g, '$1');
			if (!path.startsWith('99_refs/(ref)') || conflictingDoi(line, key) ||
				!line.includes('<!-- papedian-path ' + encodeURIComponent(path) + ' -->') ||
				markdownRefLink(path, label, md[3]) !== md[1]) return;
			return { path, key, link: md[1], label, legacy: false };
		} catch { return; }
	}
	const [, link, path, label, encoded] = match;
	if (!path || !encoded || !link) return;
	let key: string;
	try { key = decodeURIComponent(encoded); } catch { return; }
	if (conflictingDoi(line, key)) return;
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
	return mapReferenceSection(content, line => {
		const row = parseRefRow(line, renamed);
		return row ? visit(line, row) : line;
	});
}

export function mapReferenceSection(content: string, visit: (line: string) => string) {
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
		lines[i] = visit(line);
	}
	return lines.join(eol);
}

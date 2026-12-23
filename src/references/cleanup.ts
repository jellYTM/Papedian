import { App, requireApiVersion, TFile } from 'obsidian';
import { isMetaNote, readNoteProperties, REF_DIRECTORY, storedDoi } from '../metadata/note';
import { normalizeDoi } from '../metadata/doi';
import { citationKey } from './citation';
import { mapReferenceSection, mapRefRows, referenceWrites, refKey } from './ref-paths';
import { fileVersion, metaKeys, metaTargets } from './targets';

const generatedFields = new Set(['papedian_key', 'Doi', 'citation', 'title', 'author', 'year', 'journal',
	'papedian_crossref', 'papedian_provisional']);

function emptyReference(content: string) {
	const header = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(content);
	if (!header || content.slice(header[0].length).trim() !== '# Notes' || /(?:^|\s)#/m.test(header[1]!)) return;
	const props = readNoteProperties(content);
	if (Object.keys(props).some(field => !generatedFields.has(field))) return;
	if (typeof props.papedian_key !== 'string' || typeof props.citation !== 'string') return;
	const key = refKey(props.papedian_key);
	const doi = storedDoi(props);
	if (doi ? doi !== key : citationKey({ text: props.citation, number: '' }) !== key) return;
	if (props.papedian_provisional) {
		const initial = props.papedian_provisional as Record<string, unknown>;
		if (['title', 'year', 'author'].some(field => JSON.stringify(initial[field]) !== JSON.stringify(props[field]))) return;
	}
	if (props.papedian_crossref && (typeof props.papedian_crossref !== 'string' || refKey(props.papedian_crossref) !== doi)) return;
	return key;
}

interface Confirmation {
	target: TFile;
	unchanged: () => boolean;
}

export interface RetiredRef {
	confirmed?: Confirmation;
	file: TFile;
	target?: TFile;
	key: string;
	unchanged: () => boolean;
}

function incomingLinks(app: App) {
	const paths = new Set<string>();
	for (const destinations of Object.values(app.metadataCache.resolvedLinks)) {
		for (const path of Object.keys(destinations)) paths.add(path);
	}
	for (const destinations of Object.values(app.metadataCache.unresolvedLinks)) {
		for (const path of Object.keys(destinations)) paths.add(path.replace(/\.md$/i, '') + '.md');
	}
	return paths;
}

// A citation may still be present on disk while the graph index is incomplete.
async function protectedRefs(app: App) {
	const paths = incomingLinks(app);
	const keys = new Set<string>();
	for (const source of app.vault.getMarkdownFiles().filter(isMetaNote)) {
		const content = await app.vault.read(source);
		for (const match of content.matchAll(/<!-- papedian-ref (\S+) (?:unresolved|pending) -->/g)) {
			try { keys.add(refKey(decodeURIComponent(match[1]!))); } catch { continue; }
		}
		for (const match of content.matchAll(/\[\[((?:99_refs\/)?\(ref\)[^|#\]\r\n]+)/g)) {
			paths.add(match[1]!.replace(/\.md$/i, '') + '.md');
		}
	}
	return (file: TFile, key: string, replacement?: TFile) => paths.has(file.path) || paths.has(file.name) ||
		(keys.has(key) && !(replacement?.path.startsWith('99_refs/(ref)') && paths.has(replacement.path)));
}

export async function retiredRefs(app: App, pending?: Map<string, { key: string; confirmed?: Confirmation }>, active = () => true) {
	if (!requireApiVersion('1.5.7')) throw new Error('Obsidian の更新が必要です。');
	const results: RetiredRef[] = [];
	const targets = await metaTargets(app);
	const protectedRef = await protectedRefs(app);
	for (const file of app.vault.getMarkdownFiles()) {
		if (!active()) break;
		if (!file.path.startsWith(REF_DIRECTORY + '/(ref)') || (pending && !pending.has(file.path))) continue;
		const sameRef = fileVersion(app, file);
		const content = await app.vault.read(file);
		let key: string | undefined;
		try { key = emptyReference(content); } catch { continue; }
		if (!key || protectedRef(file, key, pending?.get(file.path)?.confirmed?.target) || (pending && pending.get(file.path)?.key !== key)) continue;
		const matches = targets.get(key);
		const confirmed = pending?.get(file.path)?.confirmed;
		const target = confirmed?.target ?? matches?.[0];
		if (!target && !pending) {
			results.push({ file, key, unchanged: sameRef });
			continue;
		}
		if (!target || (confirmed ? !confirmed.unchanged() : matches?.length !== 1)) continue;
		const sameMeta = fileVersion(app, target);
		results.push({ file, target, key, confirmed, unchanged: () => sameRef() && sameMeta() });
	}
	return results;
}

export async function trashRetiredRefs(app: App, rows: RetiredRef[], active: () => boolean) {
	if (referenceWrites.has(app)) throw new Error('別の参考文献を更新中です。');
	referenceWrites.add(app);
	let count = 0;
	try {
		const targets = await metaTargets(app);
		const protectedRef = await protectedRefs(app);
		for (const { file, target, key, unchanged, confirmed } of rows) {
			if (!active()) break;
			const matches = targets.get(key);
			if (!unchanged() || (confirmed && !confirmed.unchanged())) continue;
			if (protectedRef(file, key, confirmed?.target)) continue;
			if (target) {
				if (!confirmed && (matches?.length !== 1 || matches[0] !== target)) continue;
				const props = readNoteProperties(await app.vault.read(target));
				if (!confirmed && !metaKeys(props).includes(key)) continue;
			} else if (matches?.length) continue;
			if (emptyReference(await app.vault.read(file)) !== key || !unchanged() || !active()) continue;
			// Always keep a recoverable copy, even if Obsidian is set to permanent deletion.
			// eslint-disable-next-line obsidianmd/prefer-file-manager-trash-file
			await app.vault.trash(file, false);
			count++;
		}
		return count;
	} finally { referenceWrites.delete(app); }
}

// Wait for Obsidian to re-index the changed source before checking backlinks.
type QueuedRef = { key: string; confirmed?: Confirmation };
type Queue = Map<string, QueuedRef>;
const waiting = new WeakMap<App, Queue>();

export function queueConfirmedRef(app: App, file: TFile, key: string, target: TFile) {
	const queued = waiting.get(app) ?? new Map<string, QueuedRef>();
	const sameRef = fileVersion(app, file);
	const sameTarget = fileVersion(app, target);
	queued.set(file.path, { key, confirmed: { target, unchanged: () => sameRef() && sameTarget() } });
	waiting.set(app, queued);
}

export async function processCitations(app: App, source: TFile, change: (content: string) => string) {
	if (!requireApiVersion('1.5.7')) throw new Error('Obsidian の更新が必要です。');
	const moved = new Map<string, string>();
	if (requireApiVersion('1.5.7')) await app.vault.process(source, content => {
		const next = change(content);
		if (next === content) return content;
		const linked = new Set<string>();
		mapReferenceSection(next, line => {
			const marker = line.match(/<!-- papedian-ref (\S+) linked -->$/);
			if (marker?.[1]) linked.add(marker[1]);
			return line;
		});
		mapRefRows(content, (line, row) => {
			const key = refKey(row.key);
			if (row.path.startsWith(REF_DIRECTORY + '/(ref)') && linked.has(encodeURIComponent(key)) && !next.includes(row.link)) {
				moved.set(row.path + '.md', key);
			}
			return line;
		});
		return next;
	});
	if (moved.size) {
		const queued = waiting.get(app) ?? new Map<string, QueuedRef>();
		for (const [path, key] of moved) queued.set(path, { key });
		waiting.set(app, queued);
	}
}

// Recover promotions missed across restarts or title changes. The cache only nominates
// candidates. Re-read both files and check backlinks again before trashing.
export async function discoverPromotions(app: App, active: () => boolean) {
	const incoming = incomingLinks(app);
	const metas = new Set<string>();
	const live = new Map<string, TFile>();
	const refs = new Map<TFile, string>();
	for (const file of app.vault.getMarkdownFiles()) {
		const props = app.metadataCache.getFileCache(file)?.frontmatter;
		if (!props) continue;
		let doi: string | undefined;
		try { doi = storedDoi(props); } catch { continue; }
		if (!doi) continue;
		const meta: boolean = isMetaNote(file);
		if (meta) metas.add(doi);
		else if (file.path.startsWith('99_refs/(ref)') && normalizeDoi(props.papedian_key) === doi) {
			if (incoming.has(file.path)) live.set(doi, file);
			else refs.set(file, doi);
		}
	}
	const queued = waiting.get(app) ?? new Map<string, QueuedRef>();
	waiting.set(app, queued);
	for (const [file, key] of refs) {
		if (!active()) return;
		if (queued.has(file.path) || (!metas.has(key) && !live.has(key))) continue;
		try {
			if (emptyReference(await app.vault.cachedRead(file)) !== key) continue;
		} catch { continue; }
		if (metas.has(key)) queued.set(file.path, { key });
		else {
			const target = live.get(key);
			if (!target) continue;
			const current = fileVersion(app, target);
			try {
				const props = readNoteProperties(await app.vault.read(target));
				if (current() && storedDoi(props) === key && normalizeDoi(props.papedian_key) === key) {
					queueConfirmedRef(app, file, key, target);
				}
			} catch { continue; }
		}
	}
}

export async function cleanPromotedRefs(app: App, active: () => boolean) {
	const queued = waiting.get(app);
	if (!queued?.size || referenceWrites.has(app) || !active()) return 0;
	waiting.delete(app);
	const rows = await retiredRefs(app, queued, active);
	return rows.length ? trashRetiredRefs(app, rows, active) : 0;
}

import type { App, TFile } from 'obsidian';
import { isMetaNote, readNoteProperties, storedDoi } from '../metadata/note';
import { citationKey } from './citation';

export function metaKeys(props: Record<string, unknown>) {
	const doi = storedDoi(props);
	const keys = doi ? [doi] : [];
	if (typeof props.citation === 'string' && props.citation.trim()) keys.push(citationKey({ number: '', text: props.citation }));
	return keys;
}

// The metadata cache can still describe the previous checkout during a Git pull.
export async function metaTargets(app: App, read: (file: TFile) => Promise<string> = file => app.vault.read(file)) {
	const targets = new Map<string, TFile[]>();
	for (const file of app.vault.getMarkdownFiles().filter(isMetaNote)) {
		const content = await read(file);
		let keys: string[];
		try { keys = metaKeys(readNoteProperties(content)); } catch { continue; }
		for (const key of keys) {
			const files = targets.get(key) ?? [];
			files.push(file);
			targets.set(key, files);
		}
	}
	return targets;
}

export function referenceLink(file: TFile, source: TFile, alias = '') {
	const path = file.path.slice(0, -3);
	if (/[#^[\]|]/.test(path) || /[[\]|]/.test(alias)) {
		const relative = '../'.repeat(source.path.split('/').length - 1) + file.path.split('/').map(encodeURIComponent).join('/');
		const label = (alias || file.basename).replace(/[\\[\]]/g, '\\$&');
		return '[' + label + '](<' + relative + '>)';
	}
	return '[[' + path + (alias ? '|' + alias : '') + ']]';
}

export function fileVersion(app: App, file: TFile) {
	const { path } = file;
	const mtime = file.stat?.mtime;
	const size = file.stat?.size;
	return () => app.vault.getAbstractFileByPath(path) === file && file.path === path &&
		file.stat?.mtime === mtime && file.stat?.size === size;
}

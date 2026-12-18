import { App, normalizePath, requireApiVersion, TFile } from 'obsidian';
import { readNoteProperties, REF_DIRECTORY, storedDoi } from '../metadata/note';
import { refKey } from './ref-paths';
import { metaKeys } from './targets';

function collision(error: unknown) {
	return error instanceof Error && /already exists?|\bEEXIST\b/i.test(error.message);
}

export async function ensureRefDirectory(app: App) {
	const { vault } = app;
	if (vault.getAbstractFileByPath(REF_DIRECTORY)) return;
	if (requireApiVersion('1.5.7')) {
		try { await vault.createFolder(REF_DIRECTORY); }
		catch (error) {
			if (!collision(error) || (await vault.adapter.stat(REF_DIRECTORY))?.type !== 'folder') throw error;
		}
	} else throw new Error('Obsidian の更新が必要です。');
}

export async function createReference(app: App, base: string, key: string, content: string) {
	const { vault } = app;
	await ensureRefDirectory(app);
	let conflicts = 0;
	for (let n = 1; ; n++) {
		const raw = base + (n === 1 ? '' : ' (' + n + ')') + '.md';
		const path = normalizePath(raw);
		let file = vault.getAbstractFileByPath(path);
		if (!file && await vault.adapter?.exists?.(path)) {
			file = vault.getAbstractFileByPath(path);
			if (!file) continue;
		}
		if (!file) {
			try { return await vault.create(path, content); }
			catch (error) {
				if (!collision(error)) throw error;
				if (++conflicts > 12) throw new Error('同名ファイルが続いています。同期後に再試行してください：' + path);
				file = vault.getAbstractFileByPath(path);
			}
		}
		if (!(file instanceof TFile)) continue;
		// A sync or another import can create this note after the index was built.
		const existing = await vault.cachedRead(file);
		try {
			const props = readNoteProperties(existing);
			if (base.startsWith(REF_DIRECTORY + '/(meta)')) {
				if (metaKeys(props).includes(key)) return file;
			} else if (typeof props.papedian_key === 'string' && refKey(props.papedian_key) === key &&
				(key.startsWith('text:') ? !storedDoi(props) : storedDoi(props) === key)) return file;
		} catch { /* Leave an unrelated or malformed note alone. */ }
	}
}

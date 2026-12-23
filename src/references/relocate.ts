import { convertHolding, existingRefKeys, legacyInfo, reconnectHoldings } from './legacy';
import { App, requireApiVersion, TFile } from 'obsidian';
import { isMetaNote, OLD_REF_DIRECTORY, readNoteProperties, REF_DIRECTORY } from '../metadata/note';
import { ensureRefDirectory } from './library';
import { mapRefRows, moveRefLink } from './ref-paths';

export interface RefMove { file: TFile; from: string; to: string; key?: string }

export function planRefMove(file: TFile, props: Record<string, unknown>): RefMove | undefined {
	const formerRef = file.path.startsWith(OLD_REF_DIRECTORY + '/') && typeof props.papedian_key === 'string';
	const holding = isMetaNote(file) && props.status === '未所蔵';
	if (!formerRef && !holding) return;
	if (holding) return { file, from: file.path, to: REF_DIRECTORY + '/(ref)' + file.name.replace(/^\(meta\)/, ''), key: legacyInfo(file, props).key };
	return { file, from: file.path, to: REF_DIRECTORY + '/' + file.name };
}

export async function relocateRefs(app: App, moves: RefMove[], active: () => boolean) {
	const errors: string[] = [];
	let moved = 0;
	const converted = new Map<string, { file: TFile; from: string }>();
	const keys = moves.some(m => m.key) ? await existingRefKeys(app) : new Set<string>();
	for (const { file, from, to, key } of moves) {
		if (!active()) break;
		try {
			if (file.path !== from || app.vault.getAbstractFileByPath(from) !== file) continue;
			const content = await app.vault.read(file);
			const props = readNoteProperties(content);
			if (planRefMove(file, props)?.to !== to) continue;
			if (app.vault.getAbstractFileByPath(to)) throw new Error('移動先に同名ファイルがあります：' + to);
			await ensureRefDirectory(app);
			if (!active()) break;
			if (key) {
				if (keys.has(key)) throw new Error('同じ引用ノートがあるため移行を保留しました：' + from);
				await convertHolding(app, file, to, key, content);
				converted.set(key, { file, from });
				keys.add(key);
			} else await app.fileManager.renameFile(file, to);
			moved++;
		} catch (error) { errors.push(from + '：' + String(error)); }
	}

	await reconnectHoldings(app, converted, active);

	// Obsidian updates ordinary links on rename. Its link updater cannot edit
	// the HTML path stamps. Derive the old name from the preserved filename
	// so that an interrupted migration also repairs stamps on the next run.
	const destinations = new Map<string, { file: TFile; key: string }>();
	for (const file of app.vault.getMarkdownFiles()) {
		if (!file.path.startsWith(REF_DIRECTORY + '/(ref)')) continue;
		if (!active()) break;
		let props: Record<string, unknown>;
		try { props = readNoteProperties(await app.vault.cachedRead(file)); }
		catch (error) { errors.push(file.path + '：' + String(error)); continue; }
		const old = OLD_REF_DIRECTORY + '/' + file.name.slice(0, -3);
		if (typeof props.papedian_key === 'string' && !app.vault.getAbstractFileByPath(old + '.md')) {
			destinations.set(old, { file, key: props.papedian_key });
		}
	}
	if (destinations.size) {
		for (const file of app.vault.getMarkdownFiles().filter(isMetaNote)) {
			if (!active()) break;
			const update = (content: string) => mapRefRows(content, (line, row) => {
				const target = destinations.get(row.path);
				if (!target || row.key !== target.key) return line;
				return moveRefLink(line, row, target.file.path.slice(0, -3));
			}, (stamp, visible, key) => {
				const target = destinations.get(stamp);
				return !!target && target.key === key &&
					app.metadataCache.getFirstLinkpathDest(visible, file.path) === target.file;
			});
			const content = await app.vault.cachedRead(file);
			if (update(content) !== content) {
				if (requireApiVersion('1.5.7')) await app.vault.process(file, update);
			}
		}
	}
	return { moved, errors };
}

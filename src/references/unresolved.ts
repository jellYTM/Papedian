import { App, Notice, Plugin, requireApiVersion, TFile } from 'obsidian';
import { isMetaNote, storedDoi } from '../metadata/note';
import { citationKey } from './citation';
import { mapRefRows, ReferencePaths, referenceWrites, REF_PREFIX } from './ref-paths';

export async function resolveReferences(app: App) {
	const targets = new Map<string, TFile | null>();
	const sources: TFile[] = [];
	for (const file of app.vault.getMarkdownFiles().filter(isMetaNote)) {
		const cache = app.metadataCache.getFileCache(file);
		if (cache?.links?.some(link => link.link.startsWith(REF_PREFIX))) sources.push(file);
		const props = cache?.frontmatter;
		if (!props) continue;
		let doi: string | undefined;
		try { doi = storedDoi(props); } catch { continue; }
		const keys = doi ? [doi] : [];
		if (typeof props.citation === 'string') keys.push(citationKey({ number: '', text: props.citation }));
		for (const key of keys) targets.set(key, targets.has(key) ? null : file);
	}
	if (!targets.size) return;
	for (const source of sources) {
		const update = (content: string) => mapRefRows(content, (line, row) => {
			const file = targets.get(row.key);
			if (!file || file === source) return line;
			return line.replace(row.link, () => app.fileManager.generateMarkdownLink(file, source.path))
				.replace(/<!-- papedian-path \S+ --> /, '').replace(/ unresolved -->$/, ' linked -->');
		});
		const current = await app.vault.cachedRead(source);
		if (update(current) === current) continue;
		if (requireApiVersion('1.5.7')) await app.vault.process(source, update);
	}
}

export async function migrateReferencePaths(app: App) {
	if (!requireApiVersion('1.5.7')) throw new Error('Obsidian の更新が必要です。');
	if (referenceWrites.has(app)) throw new Error('別の参考文献を更新中です。完了後に再試行してください。');
	referenceWrites.add(app);
	try { return await migratePaths(app); }
	finally { referenceWrites.delete(app); }
}

async function migratePaths(app: App) {
	const paths = new ReferencePaths(app);
	await paths.load(true);
	let count = 0;
	for (const file of app.vault.getMarkdownFiles().filter(isMetaNote)) {
		const update = (content: string) => mapRefRows(content, (line, row) => {
			if (!row.legacy || app.vault.getAbstractFileByPath(row.path + '.md')) return line;
			const path = paths.path(row.key, row.label || row.key.replace(/^text:/, ''));
			return line.replace(row.link, () => row.link.replace(row.path, () => path))
				.replace(/<!-- papedian-(?:bib|ref) /, marker => '<!-- papedian-path ' + encodeURIComponent(path) + ' --> ' + marker);
		});
		const current = await app.vault.cachedRead(file);
		if (update(current) === current) continue;
		if (requireApiVersion('1.5.7')) await app.vault.process(file, update);
		count++;
	}
	return count;
}

export function registerReferenceResolution(plugin: Plugin) {
	let running = false;
	let pending = false;
	let active = true;
	plugin.register(() => { active = false; });
	const run = async () => {
		if (!active) return;
		pending = true;
		if (running) return;
		running = true;
		try {
			while (pending && active) {
				pending = false;
				await resolveReferences(plugin.app);
			}
		} catch (error) {
			new Notice('参考文献リンクを更新できませんでした。' + String(error));
		} finally { running = false; }
	};
	plugin.registerEvent(plugin.app.metadataCache.on('resolved', () => { void run(); }));
	plugin.app.workspace.onLayoutReady(() => { void run(); });
}

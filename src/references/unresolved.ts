import { App, Notice, Plugin, requireApiVersion, TFile } from 'obsidian';
import { isMetaNote, storedDoi } from '../metadata/note';
import { citationKey } from './citation';
import { mapRefRows, refKey, REF_PREFIX } from './ref-paths';

export async function resolveReferences(app: App) {
	const targets = new Map<string, TFile | null>();
	const sources: TFile[] = [];
	for (const file of app.vault.getMarkdownFiles().filter(isMetaNote)) {
		const cache = app.metadataCache.getFileCache(file);
		if (cache?.links?.some(link => link.link.startsWith(REF_PREFIX) || link.link.startsWith('99_refs/(ref)') || link.link.startsWith('03_refs/(ref)'))) sources.push(file);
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
			const file = targets.get(refKey(row.key));
			if (!file || file === source) return line;
			return line.replace(row.link, () => app.fileManager.generateMarkdownLink(file, source.path))
				.replace(/<!-- papedian-path \S+ --> /, '').replace(/ unresolved -->$/, ' linked -->');
		});
		const current = await app.vault.cachedRead(source);
		if (update(current) === current) continue;
		if (requireApiVersion('1.5.7')) await app.vault.process(source, update);
	}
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

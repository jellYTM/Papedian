import { cleanPromotedRefs, discoverPromotions, processCitations } from './cleanup';
import { App, Notice, Plugin, requireApiVersion, TFile } from 'obsidian';
import { isMetaNote, readNoteProperties } from '../metadata/note';
import { fileVersion, metaKeys, metaTargets, referenceLink } from './targets';
import { mapRefRows, refKey, REF_PREFIX } from './ref-paths';

export async function resolveReferences(app: App, active = () => true) {
	if (!requireApiVersion('1.5.7')) return;
	const sources = app.vault.getMarkdownFiles().filter(file => isMetaNote(file) &&
		app.metadataCache.getFileCache(file)?.links?.some(({ link }) => {
			const path = link.replace(/^(?:\.\.\/)+/, '').replace(/%28/gi, '(').replace(/%29/gi, ')');
			return [REF_PREFIX, '99_refs/(ref)', '03_refs/(ref)', '(ref)'].some(prefix => path.startsWith(prefix));
		}));
	if (!sources.length) return;
	const targets = await metaTargets(app, file => app.vault.cachedRead(file));
	for (const source of sources) {
		if (!active()) return;
		const current = await app.vault.cachedRead(source);
		const candidates = new Map<string, TFile>();
		mapRefRows(current, (line, row) => {
			const key = refKey(row.key);
			const files = targets.get(key);
			if (files?.length === 1 && files[0] && files[0] !== source) candidates.set(key, files[0]);
			return line;
		});
		const verified = new Map<string, { link: string; unchanged: () => boolean }>();
		for (const [key, file] of candidates) {
			const unchanged = fileVersion(app, file);
			const props = readNoteProperties(await app.vault.read(file));
			if (metaKeys(props).includes(key)) verified.set(key, { link: referenceLink(file, source), unchanged });
		}
		if (!verified.size) continue;
		const update = (content: string) => mapRefRows(content, (line, row) => {
			const target = verified.get(refKey(row.key));
			if (!active() || !target?.unchanged()) return line;
			return line.replace(row.link, () => target.link)
				.replace(/<!-- papedian-path \S+ --> /, '').replace(/ unresolved -->$/, ' linked -->');
		});
		if (!active() || update(current) === current) continue;
		await processCitations(app, source, update);
	}
}

export function registerReferenceResolution(plugin: Plugin) {
	let running = false;
	let pending = false;
	let indexed = false;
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
				if (indexed) await discoverPromotions(plugin.app, () => active);
				const count = await cleanPromotedRefs(plugin.app, () => active);
				if (count) new Notice('移行済みの引用ノート ' + count + ' 件を保管庫のゴミ箱に移動しました。');
				await resolveReferences(plugin.app, () => active);
			}
		} catch (error) {
			new Notice('参考文献リンクを更新できませんでした。' + String(error));
		} finally { running = false; }
	};
	plugin.registerEvent(plugin.app.metadataCache.on('resolved', () => { indexed = true; void run(); }));
	plugin.app.workspace.onLayoutReady(() => { void run(); });
}

import { App, requireApiVersion, TFile } from 'obsidian';
import { isMetaNote, readNoteProperties, storedDoi } from '../metadata/note';
import { citationKey } from './citation';
import { conflictingDoi, mapReferenceSection, refKey } from './ref-paths';
import { hasReferences } from './section';
import { referenceLink } from './targets';

export function legacyInfo(file: Pick<TFile, 'name'>, props: Record<string, unknown>) {
	const name = file.name.replace(/^\(meta\)/, '').replace(/\.md$/i, '');
	const text = [props.citation, props.title, name].find(v => typeof v === 'string' && v.trim()) as string | undefined;
	if (!text) throw new Error('文献名を確認してください。');
	return { key: citationKey({ number: '', text, doi: storedDoi(props) }), text };
}

export async function existingRefKeys(app: App) {
	const keys = new Set<string>();
	for (const file of app.vault.getMarkdownFiles()) {
		if (!/^(99_refs|03_refs)\/\(ref\)/.test(file.path)) continue;
		const props = readNoteProperties(await app.vault.read(file));
		if (typeof props.papedian_key === 'string') keys.add(refKey(props.papedian_key));
		const doi = storedDoi(props);
		if (doi) keys.add(doi);
	}
	return keys;
}

export async function convertHolding(app: App, file: TFile, to: string, key: string, content: string) {
	const from = file.path;
	const original = { name: file.name };
	const info = legacyInfo(original, readNoteProperties(content));
	if (info.key !== key || hasReferences(content) || app.vault.getAbstractFileByPath('02_assets/' + file.name.replace(/^\(meta\)/, '').slice(0, -3)) ||
		/^\s*-\s*(?:Source|Translation):[ \t]*(?!\[\[\]\][ \t]*\r?$)\S/m.test(content)) {
		throw new Error('原本・翻訳リンク、参考文献または書誌情報を確認してください：' + from);
	}
	await app.fileManager.renameFile(file, to);
	try {
		if (!requireApiVersion('1.5.7')) throw new Error('Obsidian を更新してください。');
		await app.fileManager.processFrontMatter(file, (props: Record<string, unknown>) => {
			const latest = legacyInfo(original, props);
			if (props.status !== '未所蔵' || latest.key !== key || latest.text !== info.text) {
				throw new Error('移行中にノートが変更されました。');
			}
			props.papedian_key = key;
			props.citation = info.text;
			delete props.status;
		});
	} catch (error) {
		if (!app.vault.getAbstractFileByPath(from) && file.path === to) await app.fileManager.renameFile(file, from);
		throw error;
	}
}

// Obsidian updates ordinary links on rename, but cannot update the reference
// row's state or path stamp. Accept either side of the rename, never another DOI.
export async function reconnectHoldings(app: App, moved: Map<string, { file: TFile; from: string }>, active: () => boolean) {
	if (!moved.size) return;
	for (const source of app.vault.getMarkdownFiles().filter(isMetaNote)) {
		if (!active()) return;
		const update = (content: string) => mapReferenceSection(content, line => {
			const marker = line.match(/<!-- papedian-ref (\S+) linked -->$/);
			const link = line.match(/^- ［[^\r\n]*?］ (\[\[([^|\]]+)(?:\|([^\]]*))?\]\]) · /);
			if (!marker?.[1] || !link?.[1] || !link[2]) return line;
			let key: string;
			try { key = refKey(decodeURIComponent(marker[1])); } catch { return line; }
			const target = moved.get(key);
			if (!target || conflictingDoi(line, key)) return line;
			const path = target.file.path.slice(0, -3);
			const visible = link[2].replace(/\.md$/, '');
			if (visible !== path && visible !== target.from.slice(0, -3) &&
				app.metadataCache.getFirstLinkpathDest(visible, source.path) !== target.file) return line;
			const next = referenceLink(target.file, source, link[3]);
			return line.replace(link[1], () => next).replace(/<!-- papedian-(?:match|bib|ref) /,
				match => '<!-- papedian-path ' + encodeURIComponent(path) + ' --> ' + match).replace(/ linked -->$/, ' unresolved -->');
		});
		const content = await app.vault.read(source);
		if (update(content) !== content && active() && requireApiVersion('1.5.7')) await app.vault.process(source, update);
	}
}

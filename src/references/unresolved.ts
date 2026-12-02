import { App, Notice, Plugin, requireApiVersion, TFile } from 'obsidian';
import { isMetaNote, storedDoi } from '../metadata/note';
import { Citation, citationKey } from './citation';

const PREFIX = '01_meta/(ref)';

// The target depends only on the normalized identity. Different titles can
// therefore label the same DOI without splitting the graph node.
export function unresolvedPath(key: string): string {
	let hash = 2166136261;
	for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
	const name = key.replace(/^text:/, '').replace(/[^\p{L}\p{N}.()-]+/gu, '_').slice(0, 75);
	return PREFIX + name + '-' + (hash >>> 0).toString(16);
}

export function unresolvedLink(ref: Citation): string {
	const label = (ref.title || ref.text).replace(/[[\]|<>\r\n]/g, ' ').trim();
	return '[[' + unresolvedPath(citationKey(ref)) + (label ? '|' + label : '') + ']]';
}

export async function resolveReferences(app: App) {
	const targets = new Map<string, TFile | null>();
	const sources: TFile[] = [];
	for (const file of app.vault.getMarkdownFiles().filter(isMetaNote)) {
		const cache = app.metadataCache.getFileCache(file);
		if (cache?.links?.some(link => link.link.startsWith(PREFIX))) sources.push(file);
		const props = cache?.frontmatter;
		if (!props) continue;
		let doi: string | undefined;
		try { doi = storedDoi(props); } catch { continue; }
		const keys = doi ? [doi] : [];
		if (typeof props.citation === 'string') keys.push(citationKey({ number: '', text: props.citation }));
		for (const key of keys) targets.set(key, targets.has(key) ? null : file);
	}
	const resolvable = new Set([...targets].filter(([, file]) => file).map(([key]) => unresolvedPath(key)));
	for (const source of sources) {
		if (!app.metadataCache.getFileCache(source)?.links?.some(link => resolvable.has(link.link))) continue;
		const update = (content: string) => content.replace(
			/^(- ［[^\r\n]*?］ )(\[\[(01_meta\/\(ref\)[^|\]\r\n]+)(?:\|[^\]\r\n]*)?\]\])( · [^\r\n]*?<!-- papedian-ref (\S+) )unresolved( -->)\r?$/gm,
			(line: string, prefix: string, _link: string, path: string, rest: string, encoded: string, end: string) => {
				let key: string;
				try { key = decodeURIComponent(encoded); } catch { return line; }
				const file = targets.get(key);
				if (!file || file === source || path !== unresolvedPath(key)) return line;
				return prefix + app.fileManager.generateMarkdownLink(file, source.path) + rest + 'linked' + end + (line.endsWith('\r') ? '\r' : '');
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

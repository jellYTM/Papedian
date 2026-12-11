import { App, requireApiVersion, stringifyYaml, TFile } from 'obsidian';
import { CrossrefUnavailable, lookupWork, PaperMetadata } from '../metadata/crossref';
import { readNoteProperties, storedDoi, REF_DIRECTORY, OLD_REF_DIRECTORY } from '../metadata/note';
import { normalizeDoi } from '../metadata/doi';
import { storageStem } from '../paper-files';
import { Citation, citationKey } from './citation';
import { refKey } from './ref-paths';

export async function ensureRefDirectory(app: App) {
	if (!app.vault.getAbstractFileByPath(REF_DIRECTORY)) {
		if (requireApiVersion('1.5.7')) await app.vault.createFolder(REF_DIRECTORY);
	}
}
export function stopNotice(reason: string) {
	return '引用先 DOI の照会を中止しました。' + reason + ' 照会できなかった引用は引用文字列で保存しました。';
}

export function isReferenceNote(file: TFile) {
	return file.extension === 'md' && (file.path.startsWith(REF_DIRECTORY + '/') || file.path.startsWith(OLD_REF_DIRECTORY + '/'));
}

export class ReferenceLibrary {
	private files = new Map<string, TFile | null>();
	private checked = new Set<string>();
	failures = 0;
	/** Set when Crossref refused or could not answer; no further lookups follow. */
	stopped?: string;

	constructor(private app: App, private online: () => boolean) {}

	async load() {
		for (const file of this.app.vault.getMarkdownFiles().filter(isReferenceNote)) {
			const props = readNoteProperties(await this.app.vault.cachedRead(file));
			if (typeof props.papedian_key !== 'string') continue;
			const key = refKey(props.papedian_key);
			this.files.set(key, this.files.has(key) ? null : file);
		}
	}

	// A note saved under an older DOI spelling takes the current one. Values
	// that only showed the DOI follow it; anything else the user wrote stays.
	private async rekey(file: TFile, old: string, key: string) {
		if (requireApiVersion('1.5.7')) await this.app.fileManager.processFrontMatter(file, (current: Record<string, unknown>) => {
			if (current.papedian_key !== old) throw new Error('引用ノートが変更されました：' + file.path);
			current.papedian_key = key;
			for (const field of Object.keys(current)) {
				if (field.toLowerCase() === 'doi' && normalizeDoi(current[field]) === key) current[field] = key;
			}
			const provisional = current.papedian_provisional as Record<string, unknown> | undefined;
			for (const target of [current, provisional]) {
				for (const field of ['title', 'citation']) if (target?.[field] === old) target[field] = key;
			}
		});
	}

	async get(ref: Citation, key = citationKey(ref)): Promise<TFile> {
		const existing = this.files.get(key);
		if (existing === null) throw new Error('引用ノートが重複しています：' + key);
		let props: Record<string, unknown> = {};
		if (existing) {
			props = readNoteProperties(await this.app.vault.cachedRead(existing));
			const stored = props.papedian_key;
			if (typeof stored !== 'string' || refKey(stored) !== key || (ref.doi && storedDoi(props) !== ref.doi)) {
				throw new Error('引用ノートの DOI を確認してください：' + existing.path);
			}
			if (stored !== key) await this.rekey(existing, stored, key);
		}
		let work: PaperMetadata | undefined;
		if (ref.doi && !this.stopped && this.online() && !this.checked.has(key) && props.papedian_crossref !== ref.doi) {
			this.checked.add(key);
			try { work = await lookupWork(ref.doi, this.online); }
			catch (error) {
				this.failures++;
				if (error instanceof CrossrefUnavailable) this.stopped = error.message;
			}
		}
		if (existing) {
			if (work) {
				const metadata = work;
				if (requireApiVersion('1.5.7')) await this.app.fileManager.processFrontMatter(existing, (current: Record<string, unknown>) => {
					if (storedDoi(current) !== metadata.Doi || current.papedian_key !== key) throw new Error('引用ノートが変更されました。');
					const provisional = current.papedian_provisional as Record<string, unknown> | undefined;
					for (const field of ['title', 'author', 'year', 'journal'] as const) {
						const value = metadata[field];
						if (value == null) continue;
						if (!current[field] || JSON.stringify(current[field]) === JSON.stringify(provisional?.[field])) current[field] = value;
					}
					current.papedian_crossref = metadata.Doi;
					delete current.papedian_provisional;
				});
			}
			return existing;
		}
		const vault = this.app.vault;
		if (!requireApiVersion('1.5.7')) throw new Error('Obsidian の更新が必要です。');
		await ensureRefDirectory(this.app);
		const fallback = { title: ref.title || ref.text, author: ref.author ? [ref.author] : [], year: ref.year || '' };
		const title = work?.title || fallback.title;
		const base = REF_DIRECTORY + '/(ref)' + storageStem(title || key);
		let path = base + '.md';
		let n = 2;
		while (vault.getAbstractFileByPath(path)) path = base + ' (' + n++ + ').md';
		const yaml = stringifyYaml({ papedian_key: key, Doi: ref.doi || '', citation: ref.text, title,
			author: work?.author ?? fallback.author, year: work?.year ?? fallback.year, journal: work?.journal || '',
			...(work ? { papedian_crossref: work.Doi } : { papedian_provisional: fallback }) });
		const file = await vault.create(path, '---\n' + yaml.trimEnd() + '\n---\n\n# Notes\n');
		this.files.set(key, file);
		return file;
	}
}

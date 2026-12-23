import { App, getFrontMatterInfo, parseYaml, requireApiVersion, TFile } from 'obsidian';
import type { PaperMetadata } from './crossref';
import type { Correction } from './editor';
import { normalizeDoi } from './doi';

type Properties = Record<string, unknown>;

export const REF_DIRECTORY = '99_refs';
export const OLD_REF_DIRECTORY = '03_refs';

export function isMetaNote(file: TFile | null): file is TFile {
	return !!file && file.extension === 'md' && (file.path.startsWith('01_meta/') || file.path.startsWith(REF_DIRECTORY + '/(meta)'));
}

function empty(value: unknown) {
	return value == null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && !value.length);
}

export function storedDoi(properties: Properties): string | undefined {
	const ids = new Set<string>();
	for (const [key, value] of Object.entries(properties)) {
		if (key.toLowerCase() !== 'doi' || empty(value)) continue;
		const doi = normalizeDoi(value);
		if (!doi) throw new Error('メタノートの DOI 欄に正しい DOI または DOI の URL を入力してください。');
		ids.add(doi);
	}
	if (ids.size > 1) throw new Error('メタノートに異なる DOI が登録されています。確認してください。');
	return [...ids][0];
}

export function readNoteProperties(content: string): Properties {
	if (requireApiVersion('1.5.7')) {
		const { frontmatter } = getFrontMatterInfo(content);
		const data: unknown = parseYaml(frontmatter);
		if (data == null) return {};
		if (typeof data === 'object' && !Array.isArray(data)) return data as Properties;
		throw new Error('メタノートのプロパティを確認してください。');
	}
	throw new Error('書誌情報の取得には Obsidian 1.5.7 以降が必要です。');
}

export function fieldIsEmpty(properties: Properties, field: string) {
	return Object.entries(properties).every(([key, value]) => key.toLowerCase() !== field.toLowerCase() || empty(value));
}

export function missingProperties(properties: Properties, work: PaperMetadata | Properties): Properties {
	const updates: Properties = {};
	for (const [field, value] of Object.entries(work)) {
		if (empty(value)) continue;
		const keys = Object.keys(properties).filter(key => key.toLowerCase() === field.toLowerCase());
		if (fieldIsEmpty(properties, field)) updates[keys[0] ?? field] = value;
	}
	return updates;
}

export async function applyWork(app: App, note: TFile, originalDoi: string | undefined, work: PaperMetadata, corrections: Correction[] = []) {
	if (!isMetaNote(note) || app.vault.getAbstractFileByPath(note.path) !== note) {
		throw new Error('対象のメタノートを開き直してください。');
	}
	if (requireApiVersion('1.4.4')) {
		// Throwing from the callback skips a redundant frontmatter rewrite.
		const unchanged = new Error('変更なし');
		let count = 0;
		try {
			await app.fileManager.processFrontMatter(note, (properties: Properties) => {
				const current = storedDoi(properties);
				if ((current && current !== work.Doi) || (originalDoi && !current)) {
					throw new Error('照会中に DOI が変更されました。メタノートを開き直してください。');
				}
				const updates = missingProperties(properties, work);
				for (const { field, before, value } of corrections) {
					const keys = Object.keys(properties).filter(key => key.toLowerCase() === field);
					if (keys.length > 1 || keys.length !== Object.keys(before).length ||
						keys.some(key => !(key in before) || JSON.stringify(properties[key]) !== JSON.stringify(before[key]))) {
						throw new Error(field + ' の値を確認して、ノートを開き直してください。');
					}
					updates[keys[0] ?? field] = value;
				}
				count = Object.keys(updates).length;
				if (!count) throw unchanged;
				Object.assign(properties, updates);
			});
		} catch (error) {
			if (error !== unchanged) throw error;
		}
		return count;
	}
	throw new Error('Obsidian の更新が必要です。');
}

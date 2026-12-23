import { App, stringifyYaml, TFile } from 'obsidian';
import { missingProperties, readNoteProperties, storedDoi } from '../metadata/note';
import { pdfDois } from '../metadata/pdf';
import { citationKey } from './citation';
import { refKey } from './ref-paths';
import { fileVersion, metaTargets } from './targets';

export async function prepareReference(app: App, ref: TFile, paper: TFile) {
	const same = fileVersion(app, ref);
	const props = readNoteProperties(await app.vault.read(ref));
	const doi = storedDoi(props);
	const citation = typeof props.citation === 'string' ? props.citation : '';
	const key = citationKey({ number: '', text: citation, doi });
	if (!ref.path.startsWith('99_refs/(ref)') || (!doi && !citation.trim()) ||
		typeof props.papedian_key !== 'string' || refKey(props.papedian_key) !== key) {
		throw new Error('引用ノートの DOI と識別子を確認してください。');
	}
	if ((await metaTargets(app)).has(key)) throw new Error('一致するメタノートがすでにあります。');
	if (doi && paper.extension.toLowerCase() === 'pdf') {
		const ids = await pdfDois(app, paper, true);
		if (ids.some(id => id !== doi)) throw new Error('原本と引用ノートの DOI が一致しません。');
	}
	return (content: string) => {
		if (!same()) throw new Error('引用ノートが変更されました。');
		const existing = readNoteProperties(content);
		if (storedDoi(existing) && storedDoi(existing) !== doi) throw new Error('テンプレートの DOI が異なります。');
		const { title, author, year, journal, tags, zotero_collections } = props;
		const info = { Doi: doi ?? '', title, author, year, journal, citation, tags, zotero_collections };
		const additions = missingProperties(existing, info);
		const next: Record<string, unknown> = { ...existing, ...additions, status: 'unread' };
		if (!doi && next.citation !== citation) throw new Error('テンプレートの引用文が異なります。');
		return '---\n' + stringifyYaml(next).trimEnd() + '\n---\n' + content.replace(/^---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/, '');
	};
}

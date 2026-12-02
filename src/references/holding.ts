import { App, requireApiVersion, TFile } from 'obsidian';
import type { ExistingMeta } from '../import-paper';
import { isMetaNote, readNoteProperties, storedDoi } from '../metadata/note';
import { pdfDois } from '../metadata/pdf';

export function existingMeta(app: App, file: TFile, doi?: string): ExistingMeta {
	return { file, async attach(paper, translation) {
		if (requireApiVersion('1.5.7')) {
			let before = '';
			const updated = await app.vault.process(file, content => {
				const props = readNoteProperties(content);
				if (props.status !== '未所蔵' || (doi && storedDoi(props) !== doi)) throw new Error('未所蔵ノートの状態が変わりました。');
				if (!/^- Source: \[\[\]\]\s*$/m.test(content) || !/^- Translation: \[\[\]\]\s*$/m.test(content)) {
					throw new Error('未所蔵ノートの Links 欄を確認してください。');
				}
				before = content;
				const link = (path: string) => '[' + path.split('/').pop()?.replace(/[[\]\\]/g, '\\$&') + '](<' +
					'../'.repeat(file.path.split('/').length - 1) + path.split('/').map(encodeURIComponent).join('/') + '>)';
				return content.replace(/^status: ['"]?未所蔵['"]?\s*$/m, 'status: unread')
					.replace(/^- Source: \[\[\]\]/m, () => '- Source: ' + link(paper))
					.replace(/^- Translation: \[\[\]\]/m, () => '- Translation: ' + link(translation));
			});
			return async () => {
				if (requireApiVersion('1.5.7')) await app.vault.process(file, content => {
					if (content !== updated) throw new Error('編集されたメタノートを確認してください：' + file.path);
					return before;
				});
			};
		}
		throw new Error('Obsidian の更新が必要です。');
	} };
}

export async function matchHolding(app: App, paper: TFile) {
	if (paper.extension.toLowerCase() !== 'pdf' || !requireApiVersion('1.5.7')) return;
	const stubs = app.vault.getMarkdownFiles().filter(file => isMetaNote(file) &&
		app.metadataCache.getFileCache(file)?.frontmatter?.status === '未所蔵');
	if (!stubs.length) return;
	const ids = await pdfDois(app, paper).catch((): string[] => []);
	if (ids.length !== 1) return;
	const matches = stubs.filter(file => {
		try { return storedDoi(app.metadataCache.getFileCache(file)?.frontmatter ?? {}) === ids[0]; }
		catch { return false; }
	});
	if (matches.length === 1 && matches[0]) return existingMeta(app, matches[0], ids[0]);
	return undefined;
}

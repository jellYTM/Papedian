import { App, Notice, requireApiVersion, TFile } from 'obsidian';
import { sourcePdf } from './metadata/pdf';
import { fillPaperLinks } from './paper-files';

export async function fillMissingPaperLinks(app: App, note: TFile) {
	const content = await app.vault.read(note);
	const paper = sourcePdf(app, note, content);
	if (!paper?.parent) throw new Error('原本 PDF を特定できません。Source または資産フォルダを確認してください。');
	const translation = app.vault.getAbstractFileByPath(paper.parent.path + '/(translate)' + paper.parent.name + '.md');
	if (!(translation instanceof TFile)) throw new Error('翻訳ノートを特定できません。');
	const fill = (text: string) => fillPaperLinks(text, note.path, paper.path, translation.path);
	if (fill(content) === content) return false;
	if (requireApiVersion('1.1.0')) await app.vault.process(note, fill);
	else throw new Error('Obsidian の更新が必要です。');
	return true;
}

export async function repairPaperLinks(app: App, note: TFile) {
	try {
		const changed = await fillMissingPaperLinks(app, note);
		new Notice(changed ? '原本と翻訳ノートへのリンクを補完しました。' : 'Links 欄は記入済みです。');
	} catch (error) { new Notice(String(error)); }
}

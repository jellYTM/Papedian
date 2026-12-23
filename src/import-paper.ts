import { App, TAbstractFile, TFile, TFolder, Vault } from 'obsidian';
import { fillPaperLinks, storageStem } from './paper-files';

export const INBOX = '00_inbox';
export interface ExistingMeta {
	file: TFile;
	attach(paper: string, translation: string, originalName?: string): Promise<() => Promise<void>>;
}
export const META = '01_meta';
export const ASSETS = '02_assets';
export const TEMPLATE = `${ASSETS}/00_template_directory`;
export const TEMPLATES = '99_templates';
export const META_TEMPLATE = TEMPLATES + '/meta_template.md';
export const TRANSLATION = '(translate).md';

interface CreatedItem {
	item: TAbstractFile;
	path: string;
	mtime?: number;
}

function record(item: TAbstractFile): CreatedItem {
	return { item, path: item.path, mtime: item instanceof TFile ? item.stat.mtime : undefined };
}

function requireSource(vault: Vault, file: TFile, path: string) {
	if (!path.startsWith(`${INBOX}/`) || vault.getAbstractFileByPath(path) !== file) {
		throw new Error(`原本の場所が変わりました。選び直してください：${path}`);
	}
}

async function requireUnused(vault: Vault, path: string) {
	if (vault.getAbstractFileByPath(path) || await vault.adapter.exists(path)) {
		throw new Error(`保存先がすでに存在します：${path}`);
	}
}

// Record each completed write separately so a failed copy of a nested template
// can be undone without recursively removing somebody else's files.
async function copyItem(vault: Vault, source: TAbstractFile, path: string, created: CreatedItem[]) {
	await requireUnused(vault, path);
	if (source instanceof TFolder) {
		await vault.createFolder(path);
		const folder = vault.getAbstractFileByPath(path);
		if (!(folder instanceof TFolder)) throw new Error(`作成したフォルダを確認できません：${path}`);
		created.push(record(folder));
		for (const child of source.children.slice()) {
			await copyItem(vault, child, `${path}/${child.name}`, created);
		}
	} else if (source instanceof TFile) {
		const data = await vault.readBinary(source);
		created.push(record(await vault.createBinary(path, data)));
	}
}

async function rollBack(vault: Vault, created: CreatedItem[]): Promise<string[]> {
	const remaining: string[] = [];
	for (const { item, path, mtime } of created.reverse()) {
		try {
			if (vault.getAbstractFileByPath(path) !== item || item.path !== path) {
				remaining.push(path);
				continue;
			}
			if (item instanceof TFolder) {
				const contents = await vault.adapter.list(path);
				if (item.children.length || contents.files.length || contents.folders.length) {
					remaining.push(path);
					continue;
				}
				// eslint-disable-next-line obsidianmd/prefer-file-manager-trash-file -- Non-forced removal guards against hidden children during rollback.
				await vault.delete(item);
			} else if (item instanceof TFile && item.stat.mtime === mtime) {
				// eslint-disable-next-line obsidianmd/prefer-file-manager-trash-file -- Keep interrupted copies recoverable in the vault trash even on Obsidian 1.0.
				await vault.trash(item, false);
			} else {
				remaining.push(path);
			}
		} catch {
			remaining.push(path);
		}
	}
	return remaining;
}

export class PaperImporter {
	private readonly active = new Set<string>();

	constructor(private readonly app: App, private readonly match?: (file: TFile) => Promise<ExistingMeta | undefined>) {}

	async run(file: TFile, target?: ExistingMeta, prepare?: (content: string) => string): Promise<TFile> {
		const basename = storageStem(file.basename, this.app.vault.adapter);
		const key = basename.toLowerCase();
		if (this.active.has(key)) throw new Error('同じ保存先への取り込みが進行中です。');
		this.active.add(key);
		try {
			return await this.importFile(file, basename, target ?? (prepare ? undefined : await this.match?.(file)), prepare);
		} finally {
			this.active.delete(key);
		}
	}

	private async importFile(file: TFile, basename: string, target?: ExistingMeta, prepare?: (content: string) => string) {
		const { vault, fileManager } = this.app;
		const sourcePath = file.path;
		requireSource(vault, file, sourcePath);
		const extension = file.name.slice(file.basename.length);
		const name = basename + (/^\.[a-z0-9]{1,12}$/i.test(extension) || !extension ? extension : '.bin');
		if (!basename || basename === '.' || basename === '..') throw new Error('原本のファイル名を変更してください。');
		const folder = `${ASSETS}/${basename}`;
		const paper = `${folder}/${name}`;
		const meta = `${META}/(meta)${basename}.md`;
		const translationName = `(translate)${basename}.md`;
		const template = vault.getAbstractFileByPath(TEMPLATE);
		const metaTemplate = vault.getAbstractFileByPath(META_TEMPLATE);
		if (!(template instanceof TFolder)) throw new Error(`フォルダが必要です：${TEMPLATE}`);
		if (!(vault.getAbstractFileByPath(`${TEMPLATE}/${TRANSLATION}`) instanceof TFile)) {
			throw new Error(`テンプレートが必要です：${TEMPLATE}/${TRANSLATION}`);
		}
		if (!(metaTemplate instanceof TFile)) throw new Error(`テンプレートが必要です：${META_TEMPLATE}`);
		if (!(vault.getAbstractFileByPath(META) instanceof TFolder)) throw new Error(`フォルダが必要です：${META}`);
		await requireUnused(vault, folder);
		if (!target) await requireUnused(vault, meta);
		const outputNames = new Set([name.normalize().toLowerCase()]);
		for (const child of template.children) {
			const output = child.name === TRANSLATION ? translationName : child.name;
			const key = output.normalize().toLowerCase();
			if (outputNames.has(key)) throw new Error(`テンプレート内の名前が保存先と重複します：${output}`);
			outputNames.add(key);
		}

		const created: CreatedItem[] = [];
		let movingSource = false;
		let undo: (() => Promise<void>) | undefined;
		try {
			await copyItem(vault, template, folder, created);
			const translation = created.find(entry => entry.path === `${folder}/${TRANSLATION}`);
			if (!translation) throw new Error('取り込み中に翻訳テンプレートが変更されました。');
			const translationPath = `${folder}/${translationName}`;
			await requireUnused(vault, translationPath);
			try {
				await fileManager.renameFile(translation.item, translationPath);
			} finally {
				// A failed link update may still have moved the copied file.
				if (translation.item.path === translationPath) translation.path = translationPath;
			}
			if (!target) {
				const templateText = await vault.read(metaTemplate);
				const content = fillPaperLinks(templateText, meta, paper, translationPath, name === file.name ? undefined : file.name);
				await requireUnused(vault, meta);
				created.push(record(await vault.create(meta, prepare ? prepare(content) : content)));
			}
			const metaNote = target?.file ?? vault.getAbstractFileByPath(meta);
			if (!(metaNote instanceof TFile)) throw new Error(`メタノートを確認できません：${meta}`);
			await requireUnused(vault, paper);
			if (target) undo = await target.attach(paper, translationPath, name === file.name ? undefined : file.name);
			requireSource(vault, file, sourcePath);
			movingSource = true;
			await fileManager.renameFile(file, paper);
			return metaNote;
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			// A link-update failure can be reported after the underlying move.
			if (movingSource && (file.path !== sourcePath || !await vault.adapter.exists(sourcePath))) {
				throw new Error(`${reason}\n原本の移動状況を確認してください：${paper}`);
			}
			const remaining = await rollBack(vault, created);
			if (undo) await undo();
			if (remaining.length) throw new Error(`${reason}\n残った項目を確認してください：\n${remaining.join('\n')}`);
			throw error;
		}
	}
}

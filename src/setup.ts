import type Papedian from './main';
import { Notice, TFile, TFolder, Vault } from 'obsidian';
import { ASSETS, INBOX, META, META_TEMPLATE, TEMPLATE, TEMPLATES, TRANSLATION } from './import-paper';
import { REF_DIRECTORY } from './metadata/note';

const folders = [INBOX, META, ASSETS, TEMPLATE, REF_DIRECTORY, TEMPLATES];
const templates = new Map([
	[META_TEMPLATE, `---
title:
author: []
year:
journal:
Doi:
status: unread
---

# Links
- Source: [[]]
- Translation: [[]]

# Notes

# References
`],
	[TEMPLATE + '/' + TRANSLATION, '# 翻訳\n\n'],
]);

function matches(vault: Vault, path: string) {
	const item = vault.getAbstractFileByPath(path);
	return templates.has(path) ? item instanceof TFile : item instanceof TFolder;
}

// Derive the flag from the eight paths so it also works after a sync or deletion.
export function setupComplete(vault: Vault) {
	return [...folders, ...templates.keys()].every(path => matches(vault, path));
}

async function exists(vault: Vault, path: string) {
	const item = vault.getAbstractFileByPath(path);
	if (item) {
		if (matches(vault, path)) return true;
		throw new Error('同じ名前のファイルとフォルダが競合しています：' + path);
	}
	if (await vault.adapter.exists(path)) {
		throw new Error('同期や索引の更新後に再実行してください：' + path);
	}
	return false;
}

export async function setupVault(vault: Vault, active = () => true) {
	const missing: string[] = [];
	for (const path of [...folders, ...templates.keys()]) {
		if (!await exists(vault, path)) missing.push(path);
	}
	let created = 0;
	for (const path of missing) {
		if (await exists(vault, path)) continue;
		if (!active()) break;
		const content = templates.get(path);
		try {
			if (content === undefined) {
				await vault.createFolder(path);
			} else await vault.create(path, content);
			created++;
		} catch (error) {
			if (!await exists(vault, path)) throw new Error(path + ' の作成に失敗しました。' + String(error));
		}
	}
	return created;
}

export function registerSetup(plugin: Papedian) {
	let running = false;
	let active = true;
	plugin.register(() => { active = false; });
	const run = async () => {
		running = true;
		try {
			const count = await setupVault(plugin.app.vault, () => active);
			if (active) new Notice((count ? count + ' 件を作成しました。' : '初期設定は完了しています。') +
				'原本を 00_inbox に入れ、【論文の追加】00_inboxの論文のPDFを取り入れる を実行してください。', 10000);
		} catch (error) {
			if (active) new Notice('初期設定を完了できませんでした。' + String(error), 10000);
		} finally { running = false; }
	};
	plugin.addMenuCommand({
		id: 'setup-vault',
		name: '【初期設定】保管庫にPapedianを設定',
		checkCallback: checking => {
			if (!active || running || setupComplete(plugin.app.vault)) return false;
			if (!checking) void run();
			return true;
		},
	});
}

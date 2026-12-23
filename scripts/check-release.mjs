// Exercise the production CommonJS bundle without access to a real vault.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileFunction } from 'node:vm';

const read = path => readFileSync(path, 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const { id, version, minAppVersion, description } = manifest;
assert.equal(id, 'papedian');
assert.equal(read('RELEASE_NOTES.md').split(/\r?\n/)[0], `## ${manifest.name} ${version}`);
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.match(minAppVersion, /^\d+\.\d+\.\d+$/);
assert.equal(JSON.parse(read('package.json')).version, version);
assert.equal(JSON.parse(read('versions.json'))[version], minAppVersion);
if (process.env.GITHUB_REF_TYPE === 'tag') assert.equal(process.env.GITHUB_REF_NAME, version);
assert.ok(description.length <= 250 && description.endsWith('.'));
for (const path of ['README.md', 'LICENSE', 'styles.css']) assert.ok(read(path).trim(), path);
const bundle = read('main.js');
assert.ok(!bundle.includes('sourceMappingURL='));
const commands = new Map();
const headings = [];
const actions = [];
const element = {
	value: '',
	createEl(tag, opts) {
		if (tag === 'h3') headings.push(opts.text);
		if (tag === 'button') actions.push(opts.text);
		return { ...element };
	},
	createDiv() { return { ...element }; },
	setText() {}, empty() {}, focus() {},
};
class Modal {
	titleEl = { ...element };
	contentEl = { ...element };
	open() { this.onOpen(); }
	close() { this.onClose(); }
}
class Plugin {
	app = {
		vault: { getAbstractFileByPath: () => null },
		workspace: { onLayoutReady() {}, getActiveFile: () => null },
		metadataCache: { on() {} },
	};
	addCommand(command) {
		assert.ok(!commands.has(command.id), command.id);
		commands.set(command.id, command);
		return command;
	}
	loadData() { return null; }
	registerView() {}
	registerInterval() {}
	registerEvent() {}
	register() {}
	addRibbonIcon() {}
	addSettingTab() {}
}
const api = { Plugin, Modal, TFile: class {}, TFolder: class {}, ItemView: class {}, FuzzySuggestModal: class {}, PluginSettingTab: class {} };
const module = { exports: {} };
compileFunction(bundle, ['module', 'exports', 'require', 'window'])(module, module.exports, name => {
	assert.equal(name, 'obsidian');
	return api;
}, { setInterval() {} });
const plugin = new module.exports.default();
await plugin.onload();
assert.equal(plugin.settings.crossrefEnabled, false);
assert.ok(!plugin.settings.lookupCited);
assert.equal(plugin.settings.keepReadingListOpen, true);
commands.get('open-grouped-menu').callback();
assert.deepEqual([...commands.keys()], ['open-grouped-menu']);
assert.ok(actions.includes('保管庫にPapedianを設定'));
assert.equal(headings.at(-1), '補完・修復');
assert.ok(headings.includes('論文の追加') && headings.includes('グラフの色分け'));
commands.clear();
const withShortcuts = new module.exports.default();
withShortcuts.loadData = () => ({ individualCommands: true });
await withShortcuts.onload();
for (const removed of ['attach-unowned-paper', 'download-paper-doi', 'download-reference-pdf', 'import-zotero-rdf',
	'show-reading-list', 'materialize-cited-papers', 'save-shared-graph', 'load-shared-graph', 'clear-graph-highlight']) {
	assert.ok(!commands.has(removed), removed);
}
assert.ok(commands.has('import-paper-references'));
assert.equal(commands.get('import-paper-references').checkCallback(true), false);
const rows = read('docs/command-names.md').split('\n').filter(line => /^\| \d+ /.test(line))
	.map(line => line.split('|').map(cell => cell.trim()));
assert.deepEqual(rows.map(row => row[2].replace(/^【[^】]+】/, '')).slice(1), actions);
assert.equal(rows.length, commands.size);
for (const row of rows) assert.equal(commands.get(row[4].slice(1, -1))?.name, row[2]);
assert.ok(commands.has('setup-vault') && commands.has('manage-graph-clusters'));
assert.equal(commands.get('setup-vault').checkCallback(true), true);
withShortcuts.app.vault.getAbstractFileByPath = path => path.endsWith('.md') ? new api.TFile() : new api.TFolder();
assert.equal(commands.get('setup-vault').checkCallback(true), false);
assert.deepEqual(actions.toSorted(), [...commands.values()].filter(c => c.id !== 'open-grouped-menu')
	.map(c => c.name.replace(/^【[^】]+】/, '')).sort());
console.log(`Papedian ${version} loaded with ${actions.length} actions in ${headings.length} groups.`);

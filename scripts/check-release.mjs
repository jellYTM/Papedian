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
const api = { Plugin, Modal, ItemView: class {}, FuzzySuggestModal: class {}, PluginSettingTab: class {} };
const module = { exports: {} };
compileFunction(bundle, ['module', 'exports', 'require', 'window'])(module, module.exports, name => {
	assert.equal(name, 'obsidian');
	return api;
}, { setInterval() {} });
const plugin = new module.exports.default();
await plugin.onload();
assert.equal(plugin.settings.crossrefEnabled, false);
assert.ok(!plugin.settings.lookupCited);
commands.get('open-grouped-menu').callback();
assert.ok(commands.has('setup-vault'));
assert.ok(headings.includes('論文の追加') && headings.includes('グラフの色分け'));
assert.equal(actions.length, commands.size - 1);
console.log(`Papedian ${version} loaded with ${actions.length} actions in ${headings.length} groups.`);

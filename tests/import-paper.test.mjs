import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { compileFunction } from 'node:vm';

// The obsidian package supplies declarations. The app supplies these classes at runtime.
class Entry {
	constructor(path) { this.path = path; }
	get name() { return this.path.split('/').at(-1); }
}
class TFile extends Entry {
	stat = { mtime: 1 };
	get basename() { return this.name.replace(/\.[^.]+$/, ''); }
}
class TFolder extends Entry {
	children = [];
}

const ts = createRequire(import.meta.url)('typescript');
const source = readFileSync(new URL('../src/import-paper.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, {
	compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText;
const importerModule = {};
const paperFiles = {};
const helpers = readFileSync(new URL('../src/paper-files.ts', import.meta.url), 'utf8');
compileFunction(ts.transpileModule(helpers, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 } }).outputText, ['exports'])(paperFiles);
compileFunction(js, ['exports', 'require'])(importerModule, id => {
	if (id === './paper-files') return paperFiles;
	assert.equal(id, 'obsidian');
	return { TFile, TFolder };
});

const template = '02_assets/00_template_directory';
const metaTemplate = '99_templates/meta_template.md';
const target = '02_assets/A';
const meta = '01_meta/(meta)A.md';
const original = '00_inbox/未読/A.pdf';

function fixture() {
	const entries = new Map();
	const parent = path => entries.get(path.slice(0, path.lastIndexOf('/')));
	function put(entry) {
		assert.ok(!entries.has(entry.path), entry.path);
		entries.set(entry.path, entry);
		parent(entry.path)?.children.push(entry);
		return entry;
	}
	function remove(entry) {
		assert.ok(entries.delete(entry.path), entry.path);
		const folder = parent(entry.path);
		if (folder) folder.children = folder.children.filter(child => child !== entry);
	}
	function addFile(path) {
		const file = new TFile(path);
		file.data = Buffer.from(path);
		return put(file);
	}
	for (const path of ['00_inbox', '00_inbox/未読', '01_meta', '02_assets', template, template + '/attachments', '99_templates']) {
		put(new TFolder(path));
	}
	for (const path of [template + '/(translate).md', template + '/attachments/example.png', metaTemplate, '00_inbox/A.pdf']) {
		addFile(path);
	}
	const paper = addFile(original);
	const vault = {
		getAbstractFileByPath: path => entries.get(path) ?? null,
		adapter: {
			exists: async path => entries.has(path),
			list: async path => {
				const { children } = entries.get(path);
				return {
					files: children.filter(item => item instanceof TFile).map(item => item.path),
					folders: children.filter(item => item instanceof TFolder).map(item => item.path),
				};
			},
		},
		createFolder: async path => put(new TFolder(path)),
		readBinary: async file => file.data,
		read: async file => file.data.toString(),
		create: (path, content) => vault.createBinary(path, Buffer.from(content)),
		createBinary: async (path, data) => {
			const file = put(new TFile(path));
			file.data = Buffer.from(data);
			return file;
		},
		trash: async file => remove(file),
		delete: async folder => {
			assert.equal(folder.children.length, 0);
			remove(folder);
		},
	};
	const fileManager = {
		renameFile: async (file, path) => {
			assert.ok(!entries.has(path), path);
			remove(file);
			file.path = path;
			put(file);
		},
	};
	const importer = new importerModule.PaperImporter({ vault, fileManager });
	return { entries, paper, vault, fileManager, importer, addFile, remove };
}

test('imports exactly the selected file and copies all template contents', async () => {
	const { importer, entries, paper } = fixture();
	const otherPaper = entries.get('00_inbox/A.pdf');
	const importedNote = await importer.run(paper);
	assert.equal(importedNote, entries.get(meta));
	assert.equal(entries.get(target + '/A.pdf'), paper);
	assert.equal(entries.get('00_inbox/A.pdf'), otherPaper);
	assert.ok(!entries.has(original));
	assert.ok(importedNote.data.toString().includes('- Source: [[02_assets/A/A.pdf]]'));
	assert.ok(importedNote.data.toString().includes('- Translation: [[02_assets/A/(translate)A.md]]'));
	for (const [from, to] of [['(translate).md', '(translate)A.md'], ['attachments/example.png', 'attachments/example.png']]) {
		assert.deepEqual(entries.get(target + '/' + to).data, entries.get(template + '/' + from).data);
	}
});

test('long titles retain a readable prefix and conflicting truncations preserve both originals', async () => {
	const { importer, addFile, entries } = fixture();
	const base = 'Very long title # '.repeat(20) + 'part';
	const note = await importer.run(addFile('00_inbox/' + base + '.pdf'));
	const stem = paperFiles.storageStem(base);
	assert.equal(stem, base.replaceAll('#', '').slice(0, 64).trimEnd());
	const second = addFile('00_inbox/' + base + '2.pdf');
	await assert.rejects(importer.run(second), /すでに存在/);
	assert.equal(entries.get(second.path), second);
	assert.ok(entries.has('02_assets/' + stem + '/' + stem + '.pdf'));
	assert.ok(note.data.toString().includes('original_filename: ' + JSON.stringify(base + '.pdf')));
});

test('Japanese, spaces and punctuation remain readable within the Windows path budget', () => {
	const { storageStem } = paperFiles;
	assert.equal(storageStem('細胞応答の解析 (第2版).rev'), '細胞応答の解析 (第2版).rev');
	assert.equal(storageStem('A:B? <C>'), 'AB C');
	assert.equal(storageStem('CON.txt'), '_CON.txt');
	const assets = 'C:\\' + 'a'.repeat(200) + '\\02_assets';
	const stem = storageStem('論文'.repeat(100), { getFullPath: () => assets });
	assert.ok(stem.startsWith('論文'));
	assert.ok((assets + '/' + stem + '/(translate)' + stem + '.md').length <= 259);
});

test('repair fills only missing Links entries and is idempotent', () => {
	const text = '---\r\ntitle: test\r\n---\r\n# Links\r\n- Source: [[custom.pdf]]\r\n# Notes\r\n- Translation: [[]]';
	const fill = content => paperFiles.fillPaperLinks(content, '01_meta/a.md', 'a.pdf', 't.md');
	const result = fill(text);
	assert.ok(result.includes('[[custom.pdf]]\r\n- Translation: [[t.md]]'));
	assert.ok(result.endsWith('# Notes\r\n- Translation: [[]]'));
	assert.equal(fill(result), result);
});

test('imports a top-level inbox file with an empty attachments folder', async () => {
	const { importer, entries, remove } = fixture();
	const paper = entries.get('00_inbox/A.pdf');
	remove(entries.get(template + '/attachments/example.png'));
	await importer.run(paper);
	assert.equal(entries.get(target + '/A.pdf'), paper);
	assert.deepEqual(entries.get(target + '/attachments').children, []);
	assert.ok(entries.has(original));
});

for (const path of [template, template + '/(translate).md', metaTemplate, '01_meta']) {
	test('preflights missing ' + path, async () => {
		const { importer, entries, paper, remove } = fixture();
		remove(entries.get(path));
		const before = [...entries];
		await assert.rejects(importer.run(paper), error => error.message.includes(path));
		assert.deepEqual([...entries], before);
	});
}

for (const path of [meta, target, template + '/A.pdf', template + '/(translate)A.md']) {
	test('protects existing destination or template name collision ' + path, async () => {
		const { importer, entries, paper, addFile } = fixture();
		addFile(path);
		const before = [...entries];
		await assert.rejects(importer.run(paper), /すでに存在|重複/);
		assert.deepEqual([...entries], before);
	});
}

for (const failAt of [target + '/attachments/example.png', target + '/(translate)A.md', meta, target + '/A.pdf']) {
	test('rolls back and can retry after failure at ' + failAt, async () => {
		const { importer, entries, paper, vault, fileManager } = fixture();
		const before = [...entries.keys()].sort();
		let fail = true;
		const intercept = (operation, pathArgument) => async (...args) => {
			if (fail && args[pathArgument] === failAt) throw new Error('test failure');
			return operation(...args);
		};
		vault.createBinary = intercept(vault.createBinary, 0);
		fileManager.renameFile = intercept(fileManager.renameFile, 1);
		await assert.rejects(importer.run(paper), /test failure/);
		assert.deepEqual([...entries.keys()].sort(), before);
		assert.equal(entries.get(original), paper);
		fail = false;
		await importer.run(paper);
		assert.equal(entries.get(target + '/A.pdf'), paper);
	});
}

test('does not discard a user edit or an unrelated new file during rollback', async () => {
	const { importer, paper, entries, addFile, fileManager } = fixture();
	const rename = fileManager.renameFile;
	fileManager.renameFile = async (file, path) => {
		if (file === paper) {
			addFile(target + '/user.md');
			entries.get(meta).stat.mtime++;
			throw new Error('test failure');
		}
		await rename(file, path);
	};
	await assert.rejects(importer.run(paper), /残った項目/);
	assert.ok(entries.has(meta));
	assert.ok(entries.has(target + '/user.md'));
	assert.equal(entries.get(original), paper);
});

test('preserves prepared notes if the file manager reports an error after the move', async () => {
	const { importer, paper, entries, fileManager } = fixture();
	const rename = fileManager.renameFile;
	fileManager.renameFile = async (file, path) => {
		await rename(file, path);
		if (file === paper) throw new Error('link update failed');
	};
	await assert.rejects(importer.run(paper), /移動状況/);
	assert.equal(entries.get(target + '/A.pdf'), paper);
	assert.ok(entries.has(meta));
});

test('can retry after a link update fails following the translation note rename', async () => {
	const { importer, paper, entries, fileManager } = fixture();
	const rename = fileManager.renameFile;
	fileManager.renameFile = async (file, path) => {
		await rename(file, path);
		throw new Error('link update failed');
	};
	await assert.rejects(importer.run(paper), /link update failed/);
	assert.ok(!entries.has(target));
	assert.equal(entries.get(original), paper);
	fileManager.renameFile = rename;
	await importer.run(paper);
	assert.equal(entries.get(target + '/A.pdf'), paper);
});

test('concurrent imports with the same destination cannot overwrite one another', async () => {
	const { importer, paper, entries } = fixture();
	const first = importer.run(paper);
	await assert.rejects(importer.run(entries.get('00_inbox/A.pdf')), /進行中/);
	await first;
	assert.equal(entries.get(target + '/A.pdf'), paper);
	assert.ok(entries.has('00_inbox/A.pdf'));
});

const setupModule = {};
const setupSource = readFileSync(new URL('../src/setup.ts', import.meta.url), 'utf8');
compileFunction(ts.transpileModule(setupSource, {
	compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, ['exports', 'require'])(setupModule, id => {
	if (id === './import-paper') return importerModule;
	if (id === './metadata/note') return { REF_DIRECTORY: '99_refs' };
	assert.equal(id, 'obsidian');
	return { TFile, TFolder };
});

test('setup command follows the actual vault, including templates restored by sync', async () => {
	const { entries, vault } = fixture();
	entries.clear();
	let command;
	setupModule.registerSetup({ app: { vault }, register() {}, addMenuCommand(c) { command = c; } });
	assert.equal(command.checkCallback(true), true);
	assert.equal(entries.size, 0);
	await setupModule.setupVault(vault);
	assert.equal(command.checkCallback(true), false);
	assert.equal(command.checkCallback(false), false);
	const templateFile = entries.get(metaTemplate);
	entries.delete(metaTemplate);
	assert.equal(command.checkCallback(true), true);
	entries.set(metaTemplate, new TFolder(metaTemplate));
	assert.equal(command.checkCallback(true), true);
	entries.set(metaTemplate, templateFile);
	assert.equal(command.checkCallback(true), false);
});

test('setup prepares an empty vault for the first import and keeps customized templates on rerun', async () => {
	const { entries, vault, importer, addFile } = fixture();
	entries.clear();
	assert.equal(await setupModule.setupVault(vault), 8);
	for (const path of ['00_inbox', '01_meta', '02_assets', template, '99_refs', '99_templates']) {
		assert.ok(entries.get(path) instanceof TFolder);
	}
	const file = await importer.run(addFile('00_inbox/A.pdf'));
	const content = await vault.read(file);
	assert.match(content, /status: unread/);
	assert.ok(content.includes('- Source: [[02_assets/A/A.pdf]]'));
	assert.ok(content.includes('- Translation: [[02_assets/A/(translate)A.md]]'));
	assert.ok(content.includes('# Notes\n\n# References'));
	assert.ok(entries.has('02_assets/A/A.pdf'));
	entries.get(metaTemplate).data = Buffer.from('My custom template');
	assert.equal(await setupModule.setupVault(vault), 0);
	assert.equal(await vault.read(entries.get(metaTemplate)), 'My custom template');
});

test('setup detects wrong types before writing and resumes after an interrupted template write', async () => {
	const { entries, vault, addFile } = fixture();
	entries.clear();
	addFile('01_meta');
	await assert.rejects(setupModule.setupVault(vault), /01_meta/);
	assert.equal(entries.size, 1);
	entries.clear();
	const create = vault.create;
	vault.create = () => { throw new Error('No space'); };
	await assert.rejects(setupModule.setupVault(vault), /No space/);
	vault.create = create;
	assert.equal(await setupModule.setupVault(vault), 2);
	assert.equal(entries.size, 8);
});

test('inbox opens the imported meta in a new tab before metadata, even if opening fails', async () => {
	const picker = {};
	const notices = [];
	const source = readFileSync(new URL('../src/inbox-picker.ts', import.meta.url), 'utf8');
	const js = ts.transpileModule(source, {
		compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
	}).outputText;
	compileFunction(js, ['exports', 'require'])(picker, id => id === 'obsidian' ? {
		FuzzySuggestModal: class { constructor(app) { this.app = app; } setPlaceholder() {} },
		Notice: class { constructor(message) { notices.push(message); } },
	} : importerModule);
	const note = new TFile(meta);
	const calls = [];
	const app = { workspace: { getLeaf(mode) {
		calls.push(mode);
		return { async openFile(file, options) { calls.push([file, options]); } };
	} } };
	const importer = { async run() { return note; } };
	const modal = new picker.InboxPicker(app, importer, file => calls.push(file));
	await modal.importPaper(new TFile(original));
	assert.deepEqual(calls, ['tab', [note, { active: true }], note]);
	calls.length = 0;
	app.workspace.getLeaf = () => { throw new Error('tab unavailable'); };
	await modal.importPaper(new TFile(original));
	assert.deepEqual(calls, [note]);
	assert.match(notices.at(-1), /開けませんでした/);
	importer.run = async () => { throw new Error('import failed'); };
	await modal.importPaper(new TFile(original));
	assert.deepEqual(calls, [note]);
	assert.match(notices.at(-1), /import failed/);
});

test('the unified inbox command requires an explicit choice before using an open reference', async () => {
	const buttons = new Map();
	const picker = {};
	const content = readFileSync(new URL('../src/inbox-picker.ts', import.meta.url), 'utf8');
	const js = ts.transpileModule(content, {
		compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
	}).outputText;
	const ref = Object.assign(new TFile('99_refs/(ref)A.md'), { extension: 'md' });
	const paper = new TFile(original);
	const metadata = new TFile(meta);
	const prepare = content => content;
	const api = {
		FuzzySuggestModal: class { constructor(app) { this.app = app; } setPlaceholder() {} },
		Modal: class { titleEl = { setText() {} }; contentEl = { createEl() {} }; open() {} close() {} },
		Setting: class {
			addButton(fn) {
				let label;
				fn({ setButtonText(s) { label = s; return this; }, setCta() { return this; }, onClick(cb) { buttons.set(label, cb); } });
				return this;
			}
		},
		Notice: class {},
	};
	compileFunction(js, ['exports', 'require'])(picker, id => id === 'obsidian' ? api : {
		isMetaNote: () => false,
		prepareReference(app, note, file) {
			assert.equal(note, ref);
			assert.equal(file, paper);
			return prepare;
		},
	});
	const calls = [];
	const app = { workspace: { getLeaf: () => ({ openFile() {} }) } };
	const importer = { run(...args) { calls.push(args); return metadata; } };
	const modal = new picker.InboxPicker(app, importer, () => {}, ref);
	modal.onChooseItem(paper);
	assert.equal(calls.length, 0);
	buttons.get('通常の取り込み')();
	await new Promise(resolve => setImmediate(resolve));
	assert.deepEqual(calls[0], [paper, undefined, undefined]);
	modal.onChooseItem(paper);
	buttons.get('このノートに紐付ける')();
	await new Promise(resolve => setImmediate(resolve));
	assert.deepEqual(calls[1], [paper, undefined, prepare]);
});

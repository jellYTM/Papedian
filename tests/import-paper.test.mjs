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
compileFunction(js, ['exports', 'require'])(importerModule, id => {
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
	assert.deepEqual(entries.get(meta).data, entries.get(metaTemplate).data);
	for (const [from, to] of [['(translate).md', '(translate)A.md'], ['attachments/example.png', 'attachments/example.png']]) {
		assert.deepEqual(entries.get(target + '/' + to).data, entries.get(template + '/' + from).data);
	}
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

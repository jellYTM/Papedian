import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compileFunction } from 'node:vm';
import ts from 'typescript';

class TFile {
	constructor(path, content) { Object.assign(this, { path, content, extension: 'md' }); }
}
const api = {
	TFile, Modal: class { constructor(app) { this.app = app; } }, FuzzySuggestModal: class {},
	requireApiVersion: () => true, stringifyYaml: JSON.stringify, parseYaml: JSON.parse,
	getFrontMatterInfo: s => ({ frontmatter: s.split('---')[1].trim() }),
};
const modules = new Map();
function load(url) {
	if (modules.has(url.href)) return modules.get(url.href);
	const exports = {};
	const js = ts.transpileModule(readFileSync(url, 'utf8'), {
		compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
	}).outputText;
	compileFunction(js, ['exports', 'require'])(exports, id =>
		id === 'obsidian' ? api : load(new URL(id + '.ts', url)));
	modules.set(url.href, exports);
	return exports;
}
const { ReferenceModal } = load(new URL('../src/references/modal.ts', import.meta.url));
const { pastedCitations, crossrefCitations } = load(new URL('../src/references/citation.ts', import.meta.url));

test('associating the original preserves the cited path, notes and supports rollback', async t => {
	t.mock.method(api, 'parseYaml', () => ({ status: '未所蔵', Doi: '10.1234/c' }));
	const { existingMeta } = load(new URL('../src/references/holding.ts', import.meta.url));
	const before = '---\nstatus: 未所蔵\n---\n# Links\n- Source: [[]]\n- Translation: [[]]\n# Notes\nPrivate notes';
	const file = new TFile('01_meta/C.md', before);
	const app = { vault: { process(target, fn) { target.content = fn(target.content); return target.content; } } };
	const rollback = await existingMeta(app, file, '10.1234/c').attach('02_assets/C/C.pdf', '02_assets/C/T.md');
	assert.equal(file.path, '01_meta/C.md');
	assert.match(file.content, /status: unread/);
	assert.ok(file.content.includes('[[02_assets/C/C.pdf]]'));
	assert.ok(file.content.endsWith('Private notes'));
	await rollback();
	assert.equal(file.content, before);
});

test('two papers share a virtual node until a differently named note acquires its DOI', async () => {
	const notes = new Map();
	const vault = {
		create(path, content) {
			assert.ok(!notes.has(path));
			const file = new TFile(path, content);
			notes.set(path, file);
			return file;
		},
		getMarkdownFiles: () => [...notes.values()], getAbstractFileByPath: path => notes.get(path),
		read: file => file.content, cachedRead: file => file.content,
		process(file, fn) { file.content = fn(file.content); return file.content; },
	};
	const app = { vault, metadataCache: { getFileCache: file => ({
		frontmatter: JSON.parse(file.content.split('---')[1]),
		links: [...file.content.matchAll(/\[\[([^|\]]+)/g)].map(match => ({ link: match[1] })),
	}) },
		fileManager: { generateMarkdownLink: file => '[[' + file.path.slice(0, -3) + ']]' } };
	const refs = crossrefCitations([{ DOI: '10.1234/C', 'article-title': 'Target' }, { unstructured: 'Other book' }]);
	assert.equal(refs.length, 2);
	for (const id of ['A', 'B']) {
		const note = vault.create('01_meta/' + id + '.md', '---\n{}\n---\n# References\nMy reference\n# Notes\nKeep me');
		const modal = new ReferenceModal(app, note, () => false);
		modal.merge(refs);
		await modal.save();
		assert.match(note.content, /\[\[01_meta\/\(ref\)10.1234_c-[a-f0-9]+\|Target\]\]/);
		assert.match(note.content, /\|Other book\]\] · Other book/);
		assert.ok(note.content.endsWith('# Notes\nKeep me'));
		const first = note.content;
		await modal.save();
		assert.equal(note.content, first);
		modal.merge(pastedCitations('2｜Other book｜10.1234/book'));
		await modal.save();
		assert.equal(note.content.split('Other book ·').length, 2);
		assert.ok(!note.content.includes('要確認'));
	}
	assert.equal(notes.size, 2);
	const { resolveReferences } = load(new URL('../src/references/unresolved.ts', import.meta.url));
	const acquired = vault.create('01_meta/(meta)Smith.pdf-name.md', '---\n{"Doi":"10.1234/C"}\n---');
	const duplicate = vault.create('01_meta/Other.md', acquired.content);
	await resolveReferences(app);
	assert.match(notes.get('01_meta/A.md').content, /10.1234_c-/);
	notes.delete(duplicate.path);
	await resolveReferences(app);
	for (const id of ['A', 'B']) {
		const source = notes.get('01_meta/' + id + '.md');
		assert.ok(source.content.includes('[[' + acquired.path.slice(0,-3) + ']]'));
		assert.ok(!source.content.includes('10.1234_c-'));
		const first = source.content;
		await resolveReferences(app);
		assert.equal(source.content, first);
	}
	const source = notes.get('01_meta/A.md');
	const modal = new ReferenceModal(app, source, () => false);
	modal.merge(refs.slice(0, 1));
	await modal.save();
	assert.equal(notes.size, 3);
	modal.merge(pastedCitations('3｜An explicit stub｜10.1234/stub'));
	modal.targets.set('10.1234/stub', 'create');
	await modal.save();
	assert.equal(notes.size, 4);
});

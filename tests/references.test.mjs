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
		modal.merge(id === 'A' ? refs : [{ ...refs[0], title: 'Alternate spelling' }, refs[1]]);
		await modal.save();
		assert.match(note.content, /\[\[01_meta\/\(ref\)Target\|(?:Target|Alternate spelling)\]\]/);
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
	assert.match(notes.get('01_meta/A.md').content, /\(ref\)Target/);
	notes.delete(duplicate.path);
	await resolveReferences(app);
	for (const id of ['A', 'B']) {
		const source = notes.get('01_meta/' + id + '.md');
		assert.ok(source.content.includes('[[' + acquired.path.slice(0,-3) + ']]'));
		assert.ok(!source.content.includes('(ref)Target'));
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

test('citation graph preserves direction, coauthors and shared unresolved nodes', async () => {
	const { readGraph } = load(new URL('../src/graph/model.ts', import.meta.url));
	const first = new TFile('01_meta/A.md', '');
	const second = new TFile('01_meta/B.md', '');
	const virtual = '01_meta/(ref)shared';
	const position = line => ({ start: { line } });
	const heading = (heading, line) => ({ heading, level: 1, position: position(line) });
	const link = (link, displayText, line) => ({ link, displayText, position: position(line) });
	const { addReferenceLines } = load(new URL('../src/references/section.ts', import.meta.url));
	first.content = addReferenceLines('# References\n', [{
		ref: { number: '1', text: 'Shared title', author: 'Baker', year: '1999' },
		link: '[[' + virtual + '|Shared title]]', unresolved: true,
	}]);
	const caches = new Map([
		[first, { frontmatter: { Title: 'First', author: ['Aoki', 'Baker'], year: 2020 },
			headings: [heading('References', 0)], links: [link(virtual, 'Shared title', 1), link(second.path, '', 2)] }],
		[second, { frontmatter: { title: 'Second' }, headings: [heading('References', 0), heading('Notes', 2)],
			links: [link(virtual, 'Shared title', 1), link(first.path, '', 3)] }],
	]);
	const papers = await readGraph({
		vault: { getMarkdownFiles: () => [first, second], cachedRead: file => file.content },
		metadataCache: { getFileCache: file => caches.get(file), getFirstLinkpathDest: path => path === second.path ? second : first.path === path ? first : null },
	});
	assert.equal(papers.size, 3);
	assert.equal(papers.get(first.path).title, 'First');
	assert.deepEqual(papers.get(first.path).authors, ['Aoki', 'Baker']);
	assert.equal(papers.get(first.path).citedBy.size, 0);
	assert.deepEqual([...papers.get(second.path).citedBy], [first.path]);
	assert.deepEqual([...papers.get(virtual).citedBy], [first.path, second.path]);
	assert.equal(papers.get(virtual).title, 'Shared title');
	assert.deepEqual(papers.get(virtual).authors, ['Baker']);
	assert.equal(papers.get(virtual).year, 1999);
	assert.equal(papers.get(second.path).year, undefined);
});

test('migration preserves aliases and manual edits and resumes with the same paths', async () => {
	const { migrateReferencePaths } = load(new URL('../src/references/unresolved.ts', import.meta.url));
	const { ReferencePaths } = load(new URL('../src/references/ref-paths.ts', import.meta.url));
	const old = '01_meta/(ref)10.1234_c-4e6d20c4';
	const row = '- ［1］ [[' + old + '|Target]] · Original <!-- papedian-ref 10.1234%2Fc unresolved -->';
	const first = new TFile('01_meta/A.md', '# References\r\n' + row + '\r\n# Notes\r\n' + row);
	const second = new TFile('01_meta/B.md', '# References\n' + row.replace('|Target', '|A variant'));
	const manual = new TFile('01_meta/M.md', '# References\n' + row.replace(old, '01_meta/(ref)Edited'));
	const files = [first, second, manual];
	const app = { vault: {
		getMarkdownFiles: () => files,
		getAbstractFileByPath: path => path === '01_meta/(ref)Target.md' ? {} : undefined,
		cachedRead: f => f.content, process(f, fn) { f.content = fn(f.content); },
	} };
	const paths = new ReferencePaths(app);
	await paths.load();
	assert.equal(paths.path('10.1234/c', 'New title'), old);
	assert.equal(await migrateReferencePaths(app), 2);
	assert.ok(first.content.includes('[[01_meta/(ref)Target (2)|Target]]'));
	assert.ok(first.content.endsWith('# Notes\r\n' + row));
	assert.ok(second.content.includes('[[01_meta/(ref)Target (2)|A variant]]'));
	assert.equal(manual.content, '# References\n' + row.replace(old, '01_meta/(ref)Edited'));
	assert.equal(await migrateReferencePaths(app), 0);
	const after = new ReferencePaths(app);
	await after.load();
	assert.equal(after.path('10.1234/c', 'New title'), '01_meta/(ref)Target (2)');
	assert.equal(after.path('10.1234/d', 'Target'), '01_meta/(ref)Target (3)');
});

test('bulk preview reuses a stored DOI, skips complete records, and protects late manual references', async () => {
	const { previewPaper } = load(new URL('../src/metadata/batch.ts', import.meta.url));
	const { saveReferences } = load(new URL('../src/references/save.ts', import.meta.url));
	const { ReferencePaths } = load(new URL('../src/references/ref-paths.ts', import.meta.url));
	const doi = '10.1234/bulk';
	const props = { DOI: doi, title: 'Keep my title', author: ['Me'], journal: 'Journal', year: 2001 };
	const head = '---\n' + JSON.stringify(props) + '\n---\n';
	const file = new TFile('01_meta/(meta)A.md', head + '# References\nManual citation');
	const app = {
		vault: { read: f => f.content, cachedRead: f => f.content, getMarkdownFiles: () => [file],
			getAbstractFileByPath: path => path === file.path ? file : null,
			process: (f, change) => { f.content = change(f.content); } },
		metadataCache: { getFileCache: () => ({ frontmatter: props }) },
	};
	const row = { file, stored: doi, input: doi, hint: '' };
	const complete = await previewPaper(app, row, doi, () => false);
	assert.equal(complete.work, undefined);
	file.content = head + '# References\n- [[]]\n# Notes\nKeep notes';
	let requests = 0;
	api.requestUrl = () => {
		requests++;
		return { status: 200, json: { message: { DOI: doi, title: ['Different title'], reference: [{ unstructured: 'Book' }] } } };
	};
	try {
		const preview = await previewPaper(app, row, doi, () => true);
		assert.deepEqual(preview.fields, []);
		assert.equal(preview.refs.length, 1);
		assert.equal(requests, 1);
		const paths = new ReferencePaths(app);
		await paths.load();
		file.content = head + '# References\nManual citation\n# Notes\nKeep notes';
		const before = file.content;
		assert.equal(await saveReferences(app, file, doi, preview.refs, undefined, { paths, active: () => true }), false);
		assert.equal(file.content, before);
	} finally { delete api.requestUrl; }
});

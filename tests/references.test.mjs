import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compileFunction } from 'node:vm';
import ts from 'typescript';

globalThis.window ??= globalThis;

class TFile {
	constructor(path, content) { Object.assign(this, { path, content, extension: 'md' }); }
}
const api = {
	TFile, normalizePath: path => path.normalize('NFC'), Modal: class { constructor(app) { this.app = app; } }, FuzzySuggestModal: class {},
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
const { crossrefCitations } = load(new URL('../src/references/citation.ts', import.meta.url));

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

test('two papers share a reference note until a differently named note acquires its DOI', async () => {
	const notes = new Map();
	const vault = {
		create(path, content) {
			assert.ok(!notes.has(path));
			const file = new TFile(path, content);
			notes.set(path, file);
			return file;
		},
		getMarkdownFiles: () => [...notes.values()], getAbstractFileByPath: path => path === '99_refs' ? {} : notes.get(path),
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
		const modal = new ReferenceModal(app, note, { doi: '', references: [] });
		modal.merge(id === 'A' ? refs : [{ ...refs[0], title: 'Alternate spelling' }, refs[1]]);
		await modal.save();
		assert.match(note.content, /\[\[99_refs\/\(ref\)Target\|(?:Target|Alternate spelling)\]\]/);
		assert.match(note.content, /\|Other book\]\] · Other book/);
		assert.ok(note.content.endsWith('# Notes\nKeep me'));
		const first = note.content;
		await modal.save();
		assert.equal(note.content, first);
		modal.merge([{ number: '2', text: 'Other book', doi: '10.1234/book' }]);
		await modal.save();
		assert.equal(note.content.split('Other book ·').length, 2);
		assert.ok(!note.content.includes('要確認'));
	}
	assert.equal([...notes.keys()].filter(path => path.startsWith('01_meta/')).length, 2);
	assert.ok(notes.has('99_refs/(ref)Target.md'));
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
	const modal = new ReferenceModal(app, source, { doi: '', references: [] });
	modal.merge(refs.slice(0, 1));
	await modal.save();
	assert.equal([...notes.keys()].filter(path => path.startsWith('01_meta/')).length, 3);
	modal.merge([{ number: '3', text: 'An explicit stub', doi: '10.1234/stub' }]);
	modal.targets.set('10.1234/stub', 'create');
	await modal.save();
	assert.ok(notes.has('99_refs/(ref)An explicit stub.md'));
	assert.ok(![...notes.keys()].some(path => path.startsWith('99_refs/(meta)')));
});

test('bulk preview reuses a stored DOI, skips complete records, and protects late manual references', async () => {
	const { previewPaper } = load(new URL('../src/metadata/batch.ts', import.meta.url));
	const { saveReferences } = load(new URL('../src/references/save.ts', import.meta.url));
	const { ReferenceLibrary } = load(new URL('../src/references/library.ts', import.meta.url));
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
		const library = new ReferenceLibrary(app, () => false);
		await library.load();
		file.content = head + '# References\nManual citation\n# Notes\nKeep notes';
		const before = file.content;
		assert.equal(await saveReferences(app, file, doi, preview.refs, undefined, { library, active: () => true }), false);
		assert.equal(file.content, before);
	} finally { delete api.requestUrl; }
});

test('native graph colors follow elapsed years, refresh old groups and preserve manual settings', async () => {
	const { applyYearPalette, yearPalette } = load(new URL('../src/graph/year-colors.ts', import.meta.url));
	const dates = [1980, '1990', 2020, 2020, 'unknown', null];
	const manual = { query: 'tag:#favorite', color: { rgb: 123, a: 1 } };
	const options = { search: '-file:"(translate)"', colorGroups: [manual] };
	let saves = 0;
	const leaf = { view: {
		dataEngine: { getOptions: () => options, setOptions: changes => Object.assign(options, changes) },
		onOptionsChange: () => saves++,
	} };
	const app = {
		vault: { getMarkdownFiles: () => dates.map((year, i) => ({ path: '01_meta/' + i + '.md', extension: 'md', year })) },
		metadataCache: { getFileCache: file => ({ frontmatter: { Year: file.year } }) },
		workspace: { getActiveViewOfType: () => null, getLeavesOfType: () => [leaf], revealLeaf: async () => {} },
	};
	const first = await applyYearPalette(app, []);
	assert.equal(first.first, 1980);
	assert.equal(first.last, 2020);
	assert.equal(first.groups.length, 3);
	assert.equal(first.groups[1].query, '(path:"01_meta/" OR path:"99_refs/") [year:1990]');
	assert.equal(new Set(first.groups.map(g => g.color.rgb)).size, 3);
	assert.deepEqual(options.colorGroups, [...first.groups, manual]);
	assert.equal(options.search, '-file:"(translate)"');
	await applyYearPalette(app, first.generated);
	assert.deepEqual(options.colorGroups, [...first.groups, manual]);
	dates.splice(0, dates.length, '1990');
	const second = await applyYearPalette(app, first.generated);
	assert.deepEqual(options.colorGroups, [...second.groups, manual]);
	assert.equal(second.groups.length, 1);
	assert.ok(Number.isInteger(second.groups[0].color.rgb));
	assert.notEqual(first.groups[1].color.rgb, second.groups[0].color.rgb);
	dates.length = 0;
	assert.throws(() => yearPalette(app), /出版年/);
	assert.equal(saves, 3);
});

test('author groups use the selected authors only, match literal names and blend RGB channels', () => {
	const { authorPalette } = load(new URL('../src/graph/author-colors.ts', import.meta.url));
	const colors = new Map([['A.B', 0xff0000], ['C', 0x0000ff], ['Z', 0x00ff00]]);
	const groups = authorPalette([['A.B'], ['C', 'A.B', 'Other'], ['C', 'A.B'], ['Other']], colors);
	assert.equal(groups.length, 2);
	assert.equal(groups[0].color.rgb, 0x800080);
	assert.equal(groups[1].color.rgb, 0xff0000);
	assert.ok(groups[0].query.includes('[author:/^A\\.B$/] [author:/^C$/]'));
	assert.ok(!groups[1].query.includes('[author:/^C$/]'));
});

test('converting legacy references enriches a shared real note, preserves hand edits and retries offline imports', async () => {
	const { materializeReferences } = load(new URL('../src/references/materialize.ts', import.meta.url));
	const files = new Map();
	const path = '01_meta/(ref)10.1234_c-4e6d20c4';
	const row = '- ［1］ [[' + path + '|Old title]] · Original <!-- papedian-ref 10.1234%2Fc unresolved -->';
	for (const name of ['A','B']) {
		const file = new TFile('01_meta/' + name + '.md', '---\n{}\n---\n# References\n' + row + '\n# Notes\nMy note');
		files.set(file.path, file);
	}
	let folder = null;
	const props = file => JSON.parse(file.content.split('---')[1]);
	const app = { vault: {
		getMarkdownFiles: () => [...files.values()], cachedRead: f => f.content,
		getAbstractFileByPath: path => path === '99_refs' ? folder : files.get(path),
		createFolder: () => { folder = {}; },
		create(path, content) { const f = new TFile(path, content); files.set(path, f); return f; },
		process(f, fn) { f.content = fn(f.content); },
	}, metadataCache: { getFileCache: file => ({ frontmatter: props(file) }) },
	fileManager: { processFrontMatter(file, fn) { const value = props(file); fn(value); file.content = file.content.replace(/---\n.*?\n---/s, () => '---\n' + JSON.stringify(value) + '\n---'); } } };
	const { pendingReferences } = load(new URL('../src/references/materialize.ts', import.meta.url));
	assert.deepEqual(await pendingReferences(app), { rows: 2, refs: 1, notes: 2 });
	assert.equal((await materializeReferences(app, () => false, () => true)).count, 2);
	assert.equal(files.size, 3);
	assert.deepEqual(await pendingReferences(app), { rows: 0, refs: 0, notes: 0 });
	const ref = files.get('99_refs/(ref)Old title.md');
	app.fileManager.processFrontMatter(ref, value => { value.title = 'Manual title'; });
	let requests = 0;
	api.requestUrl = async () => {
		requests++;
		return { status: 200, json: { message: { DOI: '10.1234/c', title: ['Fetched'], author: [{ name: 'Team' }], issued: { 'date-parts': [[1997]] } } } };
	};
	try {
		for (let i = 0; i < 2; i++) assert.equal((await materializeReferences(app, () => true, () => true)).count, 0);
		assert.equal(requests, 1);
		assert.equal(props(ref).title, 'Manual title');
		assert.equal(props(ref).year, 1997);
		assert.deepEqual(props(ref).author, ['Team']);
		for (const name of ['A','B']) assert.ok(files.get('01_meta/' + name + '.md').content.includes('[[99_refs/(ref)Old title|Old title]]'));
	} finally { delete api.requestUrl; }
});

test('title-named links in 01_meta become 99_refs notes with labels, citation data and progress', async () => {
	const { materializeReferences, pendingReferences } = load(new URL('../src/references/materialize.ts', import.meta.url));
	const stamp = path => '<!-- papedian-path ' + encodeURIComponent(path) + ' -->';
	const doiPath = '01_meta/(ref)An evaluation of causes';
	const textPath = '01_meta/(ref)Pammer, L. Explorations';
	const text = 'Pammer, L. Explorations of Turtle Cortex. PhD thesis (2017).';
	const doiRow = '- ［1］ [[' + doiPath + '|An evaluation of causes for unreliability]] · Allen, An evaluation, 1994 · [DOI](<https://doi.org/10.1073/pnas.91.22.10380>) ' +
		stamp(doiPath) + ' <!-- papedian-bib ' + encodeURIComponent(JSON.stringify({ author: 'Allen', year: '1994' })) + ' --> <!-- papedian-ref 10.1073%2Fpnas.91.22.10380 unresolved -->';
	const textRow = '- ［2］ [[' + textPath + '|' + text + ']] · ' + text + ' ' + stamp(textPath) +
		' <!-- papedian-ref ' + encodeURIComponent('text:' + text.toLowerCase()) + ' unresolved -->';
	const files = new Map();
	const note = new TFile('01_meta/(meta)Source.md', '---\n{}\n---\n# Links\n- Source: [[x.pdf]]\n# References\n' + doiRow + '\n' + textRow + '\n# Notes\nMine');
	files.set(note.path, note);
	let folder = null;
	const props = file => JSON.parse(file.content.split('---')[1]);
	const app = { vault: {
		getMarkdownFiles: () => [...files.values()], cachedRead: f => f.content,
		getAbstractFileByPath: path => path === '99_refs' ? folder : files.get(path),
		createFolder: () => { folder = {}; },
		create(path, content) { const f = new TFile(path, content); files.set(path, f); return f; },
		process(f, fn) { f.content = fn(f.content); },
	}, metadataCache: { getFileCache: file => ({ frontmatter: props(file) }) } };
	assert.deepEqual(await pendingReferences(app), { rows: 2, refs: 2, notes: 1 });
	const steps = [];
	const result = await materializeReferences(app, () => false, () => true, (done, total) => steps.push(done + '/' + total));
	assert.equal(result.count, 2);
	assert.deepEqual(steps, ['0/2', '1/2', '2/2']);
	const doiNote = files.get('99_refs/(ref)An evaluation of causes for unreliability.md');
	assert.equal(props(doiNote).Doi, '10.1073/pnas.91.22.10380');
	assert.deepEqual(props(doiNote).author, ['Allen']);
	assert.equal(props(doiNote).year, '1994');
	const textNote = [...files.values()].find(f => f.path.startsWith('99_refs/(ref)Pammer'));
	assert.equal(props(textNote).papedian_key, 'text:' + text.toLowerCase());
	assert.equal(props(textNote).citation, text);
	assert.ok(note.content.includes('[[99_refs/(ref)An evaluation of causes for unreliability|An evaluation of causes for unreliability]]'));
	assert.ok(note.content.includes(stamp('99_refs/(ref)An evaluation of causes for unreliability')));
	assert.ok(note.content.includes('[[' + textNote.path.slice(0, -3) + '|' + text + ']] · ' + text));
	assert.ok(!note.content.includes('01_meta/(ref)'));
	assert.ok(note.content.startsWith('---\n{}\n---\n# Links\n- Source: [[x.pdf]]\n'));
	assert.ok(note.content.endsWith('\n# Notes\nMine'));
	const after = note.content;
	assert.equal((await materializeReferences(app, () => false, () => true)).count, 0);
	assert.equal(note.content, after);
	assert.equal(files.size, 3);
});

test('Crossref lookups are spaced out and stop after a 429, saving the rest from citation text', async () => {
	const { pacing } = load(new URL('../src/metadata/crossref.ts', import.meta.url));
	const { materializeReferences } = load(new URL('../src/references/materialize.ts', import.meta.url));
	const row = (n, doi) => '- ［' + n + '］ [[01_meta/(ref)Paper ' + n + '|Paper ' + n + ']] · Paper ' + n + ' ' +
		'<!-- papedian-path ' + encodeURIComponent('01_meta/(ref)Paper ' + n) + ' --> <!-- papedian-ref ' + encodeURIComponent(doi) + ' unresolved -->';
	const files = new Map();
	const note = new TFile('01_meta/(meta)S.md', '---\n{}\n---\n# References\n' + row(1, '10.1234/one') + '\n' + row(2, '10.1234/two') + '\n' + row(3, '10.1234/three') + '\n');
	files.set(note.path, note);
	let folder = null;
	const props = file => JSON.parse(file.content.split('---')[1]);
	const app = { vault: {
		getMarkdownFiles: () => [...files.values()], cachedRead: f => f.content,
		getAbstractFileByPath: path => path === '99_refs' ? folder : files.get(path),
		createFolder: () => { folder = {}; },
		create(path, content) { const f = new TFile(path, content); files.set(path, f); return f; },
		process(f, fn) { f.content = fn(f.content); },
	}, metadataCache: { getFileCache: file => ({ frontmatter: props(file) }) },
	fileManager: { processFrontMatter(file, fn) { const value = props(file); fn(value); file.content = file.content.replace(/---\n.*?\n---/s, () => '---\n' + JSON.stringify(value) + '\n---'); } } };
	const before = pacing.interval;
	pacing.interval = 60;
	const times = [];
	let status = 429;
	api.requestUrl = async ({ url }) => {
		times.push(Date.now());
		const doi = decodeURIComponent(url.split('/works/')[1]);
		return { status, json: { message: { DOI: doi, title: ['Fetched ' + doi] } } };
	};
	try {
		const refused = await materializeReferences(app, () => true, () => true);
		assert.equal(times.length, 1);
		assert.match(refused.stopped, /429/);
		assert.equal(refused.count, 3);
		assert.equal(files.size, 4);
		for (const n of [1, 2, 3]) assert.equal(props(files.get('99_refs/(ref)Paper ' + n + '.md')).title, 'Paper ' + n);
		times.length = 0;
		status = 200;
		const retried = await materializeReferences(app, () => true, () => true);
		assert.equal(retried.stopped, undefined);
		assert.equal(times.length, 3);
		for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 55, 'requests must be spaced');
		for (const n of [1, 2, 3]) assert.equal(props(files.get('99_refs/(ref)Paper ' + n + '.md')).title, 'Fetched 10.1234/' + ['one', 'two', 'three'][n - 1]);
		status = 503;
		const { lookupWork, CrossrefUnavailable } = load(new URL('../src/metadata/crossref.ts', import.meta.url));
		await assert.rejects(lookupWork('10.1234/one'), error => error instanceof CrossrefUnavailable);
	} finally {
		pacing.interval = before;
		delete api.requestUrl;
	}
});

test('DOIs deposited with typographic hyphens are re-keyed, looked up with ASCII hyphens and keep the file name', async () => {
	const { normalizeDoi } = load(new URL('../src/metadata/doi.ts', import.meta.url));
	const { materializeReferences } = load(new URL('../src/references/materialize.ts', import.meta.url));
	const odd = '10.1016/0006‐8993(74)90627‐1';
	const fixed = '10.1016/0006-8993(74)90627-1';
	assert.equal(normalizeDoi(odd), fixed);
	assert.equal(normalizeDoi('10.1234/a–b−c'), '10.1234/a-b-c');
	const path = '99_refs/(ref)10.10160006‐8993(74)90627‐1';
	const url = encodeURIComponent(odd).replace('%2F', '/');
	const row = '- ［82］ [[' + path + '|' + odd + ']] · ' + odd + ' · [DOI](<https://doi.org/' + url + '>) ' +
		'<!-- papedian-path ' + encodeURIComponent(path) + ' --> <!-- papedian-ref ' + encodeURIComponent(odd) + ' unresolved -->';
	const files = new Map();
	const source = new TFile('01_meta/(meta)Leopard.md', '---\n{}\n---\n# References\n' + row + '\n# Notes\nMine');
	const provisional = { title: odd, author: [], year: '' };
	const ref = new TFile(path + '.md', '---\n' + JSON.stringify({ papedian_key: odd, Doi: odd, citation: odd, title: odd, author: [], year: '', journal: '', papedian_provisional: provisional }) + '\n---\n\n# Notes\nMy memo');
	for (const f of [source, ref]) files.set(f.path, f);
	const props = file => JSON.parse(file.content.split('---')[1]);
	const app = { vault: {
		getMarkdownFiles: () => [...files.values()], cachedRead: f => f.content,
		getAbstractFileByPath: p => p === '99_refs' ? {} : files.get(p),
		create() { throw new Error('must reuse the existing note'); },
		process(f, fn) { f.content = fn(f.content); },
	}, metadataCache: { getFileCache: file => ({ frontmatter: props(file) }) },
	fileManager: { processFrontMatter(file, fn) { const value = props(file); fn(value); file.content = file.content.replace(/---\n.*?\n---/s, () => '---\n' + JSON.stringify(value) + '\n---'); } } };
	const urls = [];
	api.requestUrl = async params => {
		urls.push(params.url);
		return { status: 200, json: { message: { DOI: fixed, title: ['Effects of 3-acetylpyridine'], 'container-title': ['Brain Research'], issued: { 'date-parts': [[1974]] } } } };
	};
	try {
		const result = await materializeReferences(app, () => true, () => true);
		assert.equal(result.count, 1);
		assert.deepEqual(urls, ['https://api.crossref.org/works/' + fixed]);
	} finally { delete api.requestUrl; }
	assert.equal(files.size, 2);
	const note = props(ref);
	assert.equal(note.papedian_key, fixed);
	assert.equal(note.Doi, fixed);
	assert.equal(note.citation, fixed);
	assert.equal(note.title, 'Effects of 3-acetylpyridine');
	assert.equal(note.journal, 'Brain Research');
	assert.ok(ref.content.endsWith('# Notes\nMy memo'));
	assert.ok(source.content.includes('[[' + path + '|' + fixed + ']] · ' + fixed + ' · [DOI](<https://doi.org/' + fixed + '>)'));
	assert.ok(source.content.includes('<!-- papedian-path ' + encodeURIComponent(path) + ' -->'));
	assert.ok(source.content.includes('<!-- papedian-ref ' + encodeURIComponent(fixed) + ' unresolved -->'));
	const after = source.content;
	assert.equal((await materializeReferences(app, () => false, () => true)).count, 0);
	assert.equal(source.content, after);
});

test('a chosen year range spans the full blue-to-red scale and leaves other years uncoloured', () => {
	const { yearPalette, paperYears, hueColor } = load(new URL('../src/graph/year-colors.ts', import.meta.url));
	const dates = [1970, 1990, 2000, '2010', 2024, 'n.d.'];
	const app = {
		vault: { getMarkdownFiles: () => dates.map((year, i) => ({ path: (i % 2 ? '99_refs/(ref)' : '01_meta/') + i + '.md', extension: 'md', year })) },
		metadataCache: { getFileCache: file => ({ frontmatter: { year: file.year } }) },
	};
	assert.deepEqual(paperYears(app), [1970, 1990, 2000, 2010, 2024]);
	const ranged = yearPalette(app, { from: 1990, to: 2010 });
	assert.deepEqual(ranged.groups.map(g => g.query.match(/\d{4}/)[0]), ['1990', '2000', '2010']);
	assert.equal(ranged.groups[0].color.rgb, hueColor(220));
	assert.equal(ranged.groups[2].color.rgb, hueColor(8));
	assert.equal(ranged.groups[1].color.rgb, hueColor(114));
	assert.equal(yearPalette(app, { from: 2000, to: 2000 }).groups.length, 1);
	assert.throws(() => yearPalette(app, { from: 1950, to: 1960 }), /1950〜1960/);
	assert.equal(yearPalette(app).groups.length, 5);
});

test('read and owned papers are told apart by status and folder, with read taking priority', () => {
	const { paperKinds, statusGroups, READ_STATUS } = load(new URL('../src/graph/status-colors.ts', import.meta.url));
	for (const status of ['read', 'read (2nd : extended data)', 'read(3rd: methods)']) assert.ok(READ_STATUS.test(status), status);
	for (const status of ['reading', 'unread', 'retired', '']) assert.ok(!READ_STATUS.test(status), status);
	const notes = [
		['01_meta/(meta)A.md', 'read'], ['01_meta/(meta)B.md', 'read(3rd: methods)'], ['01_meta/(meta)C.md', 'reading'],
		['01_meta/(meta)D.md', 'unread'], ['01_meta/(meta)E.md', undefined], ['99_refs/(ref)F.md', undefined], ['99_refs/(meta)G.md', '未所蔵'],
		['02_assets/A/(translate)A.md', 'read'], ['99_refs/(meta)Acquired.md', 'unread'], ['01_meta/(meta)Old.md', '未所蔵'],
	];
	const app = {
		vault: { getMarkdownFiles: () => notes.map(([path, status]) => ({ path, status, extension: 'md' })) },
		metadataCache: { getFileCache: file => ({ frontmatter: file.status === undefined ? {} : { status: file.status } }) },
	};
	assert.deepEqual(paperKinds(app), { read: 2, owned: 4, unowned: 3 });
	const groups = statusGroups({ read: 0x00ff00, owned: 0x0000ff });
	assert.ok(groups[0].query.endsWith('[status:/^read(?!ing)/]'));
	assert.ok(groups[1].query.includes('path:"99_refs/(meta)"'));
	assert.ok(groups[1].query.includes('-[status:"未所蔵"]'));
	assert.deepEqual(groups.map(g => g.color.rgb), [0x00ff00, 0x0000ff]);
	assert.ok(statusGroups({ unowned: 1 })[0].query.endsWith('-(' + groups[1].query + ')'));
});

test('a queued DOI is not sent when consent is withdrawn before dispatch', async () => {
	const { lookupRecord, pacing } = load(new URL('../src/metadata/crossref.ts', import.meta.url));
	const interval = pacing.interval;
	const requests = [];
	let release;
	const gate = new Promise(resolve => { release = resolve; });
	let allowed = true;
	api.requestUrl = async ({ url }) => {
		requests.push(url);
		await gate;
		return { status: 200, json: { message: { DOI: '10.1234/one' } } };
	};
	try {
		pacing.interval = 0;
		const first = lookupRecord('10.1234/one');
		const second = lookupRecord('10.1234/two', () => allowed);
		allowed = false;
		release();
		await first;
		await assert.rejects(second, /取り消し/);
		assert.deepEqual(requests, ['https://api.crossref.org/works/10.1234/one']);
	} finally { delete api.requestUrl; pacing.interval = interval; }
});

test('normalizing a DOI URL preserves a custom citation and label containing the old DOI', () => {
	const { normalizeDoi } = load(new URL('../src/metadata/doi.ts', import.meta.url));
	const { mapRefRows, rekeyRefLine } = load(new URL('../src/references/ref-paths.ts', import.meta.url));
	const key = '10.1234/x–y';
	const fixed = '10.1234/x-y';
	assert.equal(normalizeDoi('https://doi.org/' + encodeURIComponent(key)), fixed);
	const path = '99_refs/(ref)Title';
	const label = 'My label ' + key;
	const citation = 'Transcribed as ' + key;
	const prefix = '# References\n- ［1］ [[' + path + '|' + label + ']] · ' + citation;
	const stamp = '<!-- papedian-path ' + encodeURIComponent(path) + ' --> ';
	const before = prefix + ' · [DOI](<https://doi.org/10.1234/x%E2%80%93y>) ' + stamp + '<!-- papedian-ref ' + encodeURIComponent(key) + ' unresolved -->';
	assert.equal(mapRefRows(before, rekeyRefLine), prefix + ' · [DOI](<https://doi.org/' + fixed + '>) ' + stamp + '<!-- papedian-ref ' + encodeURIComponent(fixed) + ' unresolved -->');
});

function migrateFrontMatter(file, change) {
	const props = JSON.parse(file.content.split('---')[1]);
	change(props);
	file.content = file.content.replace(/^---\n.*\n---/, '---\n' + JSON.stringify(props) + '\n---');
}

test('bulk relocation converts holdings and notes that changed after preview or collided', async () => {
	const { planRefMove, relocateRefs } = load(new URL('../src/references/relocate.ts', import.meta.url));
	const files = new Map();
	const add = (path, props) => {
		const file = new TFile(path, '---\n' + JSON.stringify(props) + '\n---\n# Notes\nMy notes');
		file.name = path.split('/').at(-1);
		files.set(path, file);
		return file;
	};
	const moves = ['A', 'B', 'C'].map(id => planRefMove(add('01_meta/(meta)' + id + '.md', { status: '未所蔵' }), { status: '未所蔵' }));
	add('99_refs/(ref)B.md', { title: 'Other paper' });
	moves[2].file.content = moves[2].file.content.replace('未所蔵', 'unread');
	const app = { vault: { getAbstractFileByPath: p => p === '99_refs' ? {} : files.get(p),
		read: file => file.content, cachedRead: file => file.content, getMarkdownFiles: () => [...files.values()] },
		fileManager: { processFrontMatter: migrateFrontMatter, renameFile: (file, path) => { files.delete(file.path); file.path = path; files.set(path, file); } } };
	const run = () => relocateRefs(app, moves, () => true);
	const result = await run();
	assert.equal(result.moved, 1);
	assert.equal(result.errors.length, 1);
	assert.ok(files.get('99_refs/(ref)A.md').content.endsWith('My notes'));
	assert.ok(files.has('01_meta/(meta)B.md'));
	assert.ok(files.has('01_meta/(meta)C.md'));
	assert.equal((await run()).moved, 0);
});

test('the batch command previews and moves a DOI-less holding only on apply', async () => {
	const { BatchMetadataModal } = load(new URL('../src/metadata/batch.ts', import.meta.url));
	const file = new TFile('01_meta/(meta)Book.md', '---\n{"status":"未所蔵"}\n---\n# Notes\nKeep');
	file.name = '(meta)Book.md';
	const app = { vault: { getMarkdownFiles: () => [file], cachedRead: f => f.content, read: f => f.content,
		getAbstractFileByPath: path => path === '99_refs' ? {} : path === file.path ? file : null },
		fileManager: { processFrontMatter: migrateFrontMatter, renameFile: (f, path) => { f.path = path; } } };
	const buttons = new Map();
	const el = () => ({ setText() {}, empty() {}, createEl: el });
	api.Setting = class {
		setName() { return this; }
		setDesc() { return this; }
		addText(fn) { fn({ setPlaceholder() { return this; }, setValue() { return this; }, onChange() {} }); return this; }
		addToggle(fn) { fn({ setValue() { return this; }, onChange() {} }); return this; }
		addButton(fn) {
			let label;
			fn({ setButtonText(v) { label = v; return this; }, setCta() { return this; }, onClick(cb) { buttons.set(label, cb); } });
			return this;
		}
	};
	try {
		const modal = new BatchMetadataModal(app, () => true);
		modal.titleEl = el();
		modal.contentEl = el();
		await modal.onOpen();
		await buttons.get('Crossref に照会して確認')();
		assert.equal(file.path, '01_meta/(meta)Book.md');
		await buttons.get('一括で反映')();
		assert.equal(file.path, '99_refs/(ref)Book.md');
		assert.ok(file.content.endsWith('# Notes\nKeep'));
		assert.match(file.content, /text:book/);
		assert.ok(!file.content.includes('未所蔵'));
	} finally { delete api.Setting; }
});

test('searching 20,000 authors renders one page and preserves a selected color across searches', async () => {
	const { AuthorColorModal } = load(new URL('../src/graph/author-colors.ts', import.meta.url));
	let search;
	let apply;
	let result;
	let added = [];
	const pickers = [];
	class Element {
		createDiv() { return new Element(); }
		createSpan() { return new Element(); }
		createEl(tag, options) {
			const el = new Element();
			if (options?.cls === 'papedian-author-result') added.push([options.text, el]);
			if (options?.type === 'color') pickers.push(el);
			return el;
		}
		empty() {}
		setText() {}
	}
	api.Setting = class {
		controlEl = new Element();
		setName() { return this; }
		addText(fn) { fn({ onChange(cb) { search = cb; } }); return this; }
		addButton(fn) {
			let text;
			fn({ buttonEl: {}, setButtonText(value) { text = value; return this; }, setCta() { return this; },
				onClick(cb) { if (text === 'グラフに反映') apply = cb; } });
			return this;
		}
	};
	try {
		const names = Array.from({ length: 20000 }, (_, i) => 'Author ' + String(i).padStart(5, '0'));
		const file = new TFile('01_meta/Test.md', '');
		const modal = new AuthorColorModal({ vault: { getMarkdownFiles: () => [file] },
			metadataCache: { getFileCache: () => ({ frontmatter: { author: names } }) } }, groups => { result = groups; });
		modal.titleEl = new Element();
		modal.contentEl = new Element();
		modal.close = () => {};
		modal.onOpen();
		assert.equal(added.length, 30);
		assert.equal(pickers.length, 0);
		added = [];
		search('AUTHOR 19999');
		assert.deepEqual(added.map(([name]) => name), ['Author 19999']);
		added[0][1].onclick();
		pickers[0].value = '#ad5100';
		pickers[0].oninput();
		added = [];
		search('');
		assert.equal(added.length, 30);
		assert.equal(pickers.length, 1);
		await apply();
		assert.equal(result[0].color.rgb, 0xad5100);
		assert.match(result[0].query, /19999/);
	} finally { delete api.Setting; }
});

test('reading list distinguishes unread, reading, read and unowned using the graph status rules', () => {
	const { readingState } = load(new URL('../src/graph/status-colors.ts', import.meta.url));
	const meta = new TFile('01_meta/Title.md', '');
	assert.equal(readingState(meta, undefined), 'unread');
	assert.equal(readingState(meta, 'reading'), 'reading');
	assert.equal(readingState(meta, 'read (2nd)'), 'read');
	assert.equal(readingState(meta, '未所蔵'), 'unowned');
	assert.equal(readingState(new TFile('99_refs/(ref)Other.md', ''), undefined), 'unowned');
});

function citationVault() {
	const files = new Map();
	const app = {
		vault: {
			getMarkdownFiles: () => [...files.values()], getAbstractFileByPath: path => files.get(path),
			read: file => file.content, cachedRead: file => file.content,
			process(file, change) { file.content = change(file.content); },
		}, metadataCache: { getFileCache: () => ({ links: [{ link: '99_refs/(ref)Old' }], frontmatter: {} }) },
	};
	function note(path, props, body = '') {
		const file = new TFile(path, '---\n' + JSON.stringify(props) + '\n---\n' + body);
		files.set(path, file);
		return file;
	}
	return { app, note, files };
}

test('citation import and automatic promotion use the DOI in the synced file, including a conflicting manual selection', async () => {
	const { saveReferences } = load(new URL('../src/references/save.ts', import.meta.url));
	const { resolveReferences } = load(new URL('../src/references/unresolved.ts', import.meta.url));
	const { app, note } = citationVault();
	const doi = '10.1234/paper';
	const source = note('01_meta/Source.md', {});
	const target = note('01_meta/sub/Paper.md', { Doi: doi });
	const wrong = note('01_meta/Other/Paper.md', { Doi: '10.1234/another' });
	app.metadataCache.getFileCache = file => ({ frontmatter: { Doi: file === wrong ? doi : '' }, links: [{ link: '99_refs/(ref)Old' }] });
	const refs = [{ number: '1', text: 'Paper', doi }];
	await assert.rejects(saveReferences(app, source, undefined, refs, new Map([[doi, wrong]])), /DOI が引用と異なります/);
	await saveReferences(app, source, undefined, refs);
	assert.ok(source.content.includes('[[01_meta/sub/Paper]]'));
	const old = '99_refs/(ref)Old';
	const row = '- ［2］ [[' + old + '|Paper]] · Paper <!-- papedian-path ' + encodeURIComponent(old) + ' --> <!-- papedian-ref 10.1234%2Fpaper unresolved -->';
	const second = note('01_meta/Second.md', {}, '# References\n' + row);
	await resolveReferences(app);
	assert.ok(second.content.includes('[[' + target.path.slice(0, -3) + ']]'));
});

test('audit previews portable DOI links, preserves manual prose and fences, and validates changes again on apply', async () => {
	const { inspectCitationLinks, repairCitationLinks } = load(new URL('../src/references/audit.ts', import.meta.url));
	const { app, note, files } = citationVault();
	const makeRow = (link, id, state = 'linked') => '- ［1］ ' + link + ' · Citation · [DOI](<https://doi.org/10.1234/' + id + '>) <!-- papedian-ref 10.1234%2F' + id + ' ' + state + ' -->';
	const wrong = makeRow('[[Wrong|My label]]', 'a');
	const fallback = makeRow('[Old](../01_meta/Old.md)', 'b');
	const ambiguous = makeRow('[[Other]]', 'c');
	const missing = makeRow('[[Missing]]', 'd');
	const conflict = makeRow('[[Wrong]]', 'a').replace('doi.org/10.1234/a', 'doi.org/10.1234/d');
	const section = [wrong, fallback, ambiguous, missing, conflict, 'Manual [[Other]]', '```', wrong, '```', '# Notes', wrong].join('\r\n');
	const source = note('01_meta/Source.md', {}, '# References\r\n' + section);
	source.content = source.content.replace(/(?<!\r)\n/g, '\r\n');
	note('01_meta/Folder/Correct.md', { Doi: '10.1234/a' });
	note('01_meta/Wrong.md', { Doi: '10.1234/wrong' });
	note('99_refs/(ref)Book.md', { Doi: '10.1234/b', papedian_key: '10.1234/b' });
	note('01_meta/C.md', { Doi: '10.1234/c' });
	note('01_meta/duplicate.md', { Doi: '10.1234/c' });
	const review = await inspectCitationLinks(app);
	assert.equal(review.length, 5);
	assert.equal(review.filter(row => row.replacement).length, 2);
	assert.ok(review.some(row => row.reason?.includes('複数')));
	assert.ok(review.some(row => row.reason?.includes('表示 DOI')));
	const old = source.content;
	const collision = note('01_meta/new-after-preview.md', { Doi: '10.1234/a' });
	source.content = source.content.replace(fallback, fallback.replace('Citation', 'Hand edit'));
	assert.equal(await repairCitationLinks(app, review), 0);
	files.delete(collision.path);
	source.content = old;
	assert.equal(await repairCitationLinks(app, review), 2);
	const expected = old.replace('[[Wrong|My label]]', '[[01_meta/Folder/Correct|My label]]')
		.replace(fallback, makeRow('[[99_refs/(ref)Book|Old]]', 'b', 'unresolved')
			.replace('<!-- papedian-ref', '<!-- papedian-path ' + encodeURIComponent('99_refs/(ref)Book') + ' --> <!-- papedian-ref'));
	assert.equal(source.content, expected);
	assert.equal((await inspectCitationLinks(app)).filter(row => row.replacement).length, 0);
});

test('shared graph presets transfer filters and colors while omitting device view state', () => {
	const { sharedOptions } = load(new URL('../src/graph/shared.ts', import.meta.url));
	const options = { search: 'path:"01_meta/"', colorGroups: [{ query: '[year:2005]', color: { a: 1, rgb: 123 } }], showArrow: true, linkDistance: 90 };
	assert.deepEqual(sharedOptions({ ...options, scale: 1.3, close: true }), options);
	assert.throws(() => sharedOptions({ ...options, showArrow: 'false' }));
});

test('promoted refs go to local trash only after the last backlink is resolved', async () => {
	const { resolveReferences } = load(new URL('../src/references/unresolved.ts', import.meta.url));
	const { cleanPromotedRefs, retiredRefs, trashRetiredRefs } = load(new URL('../src/references/cleanup.ts', import.meta.url));
	const { app, note, files } = citationVault();
	const doi = '10.1234/promoted';
	const path = '99_refs/(ref)Old';
	const props = { papedian_key: doi, Doi: doi, citation: 'Old', title: 'Old' };
	const ref = note(path + '.md', props, '# Notes\n');
	const meta = note('01_meta/(meta)New.md', { Doi: doi });
	const row = '- ［1］ [[' + path + '|Old]] · Old <!-- papedian-path ' + encodeURIComponent(path) +
		' --> <!-- papedian-ref ' + encodeURIComponent(doi) + ' unresolved -->';
	const first = note('01_meta/A.md', {}, '# References\n' + row);
	const second = note('01_meta/B.md', {}, '# References\n' + row);
	app.metadataCache.resolvedLinks = { [first.path]: { [ref.path]: 1 }, [second.path]: { [ref.path]: 1 } };
	app.metadataCache.unresolvedLinks = {};
	app.vault.trash = (file, system) => {
		assert.equal(system, false);
		assert.equal(file, ref);
		files.delete(file.path);
	};
	const active = () => true;
	await resolveReferences(app);
	for (const file of [first, second]) assert.ok(file.content.includes('[[01_meta/(meta)New]]'));
	assert.ok(files.has(ref.path));
	app.metadataCache.resolvedLinks = { 'Other.md': { [ref.path]: 1 } };
	assert.equal((await retiredRefs(app)).length, 0);
	app.metadataCache.resolvedLinks = {};
	assert.equal(await cleanPromotedRefs(app, active), 1);
	assert.ok(!files.has(ref.path));
	assert.ok(files.has(meta.path));
	assert.equal(await cleanPromotedRefs(app, active), 0);

	files.set(ref.path, ref);
	const preview = await retiredRefs(app);
	assert.equal(preview.length, 1);
	ref.content += 'Private note';
	assert.equal(await trashRetiredRefs(app, preview, active), 0);
	assert.equal((await retiredRefs(app)).length, 0);
	ref.content = ref.content.replace('Private note', '');
	note('01_meta/Duplicate.md', { Doi: doi });
	assert.equal((await retiredRefs(app)).length, 0);
	assert.ok(files.has(ref.path));
});

test('review similar titles offline, confirm selected sources only and retain the decision on reimport', async () => {
	const { findMatches, applyMatch } = load(new URL('../src/references/match.ts', import.meta.url));
	const { saveReferences } = load(new URL('../src/references/save.ts', import.meta.url));
	const { addReferenceLines } = load(new URL('../src/references/section.ts', import.meta.url));
	const { cleanPromotedRefs } = load(new URL('../src/references/cleanup.ts', import.meta.url));
	const { app, note, files } = citationVault();
	const text = 'Sato K, Tanaka M. Learning on sparse graphs. 2018.';
	const path = '99_refs/(ref)Old';
	const ref = note(path + '.md', { citation: text, title: text, papedian_key: 'text:' + text.toLowerCase() }, '# Notes\n');
	const entry = { ref: { number: '3', text }, link: '[[' + path + '|Old title]]', unresolved: true };
	const section = addReferenceLines('# References\n', [entry]);
	const a = note('01_meta/A.md', {}, section);
	const b = note('01_meta/B.md', {}, section);
	const title = 'Learning on Sparse Graphs';
	const best = note('01_meta/One.md', { title, author: ['Keiko Sato', 'Mika Tanaka'], year: 2018, Doi: '10.1234/one' });
	note('01_meta/Two.md', { title, author: ['Ken Sato'], year: 2020 });
	note('01_meta/Unrelated.md', { title: 'Statistical inference', author: ['Keiko Sato'], year: 2018 });
	const [group] = await findMatches(app);
	assert.equal(group.rows.length, 2);
	assert.equal(group.options.length, 2);
	assert.equal(group.options[0].candidate.file, best);
	assert.ok(group.options[1].reasons.includes('出版年が異なる'));
	const before = b.content;
	assert.equal(await applyMatch(app, group, group.options[0].candidate, [group.rows[0]]), 1);
	assert.equal(b.content, before);
	assert.ok(a.content.includes('[[01_meta/One|Old title]] · ' + text));
	assert.ok(a.content.includes('10.1234%2Fone linked -->'));
	assert.ok(a.content.includes('https://doi.org/10.1234/one'));
	assert.equal(await saveReferences(app, a, undefined, [entry.ref]), false);
	app.metadataCache.resolvedLinks = { [b.path]: { [ref.path]: 1 } };
	app.metadataCache.unresolvedLinks = {};
	assert.equal(await cleanPromotedRefs(app, () => true), 0);
	const [remaining] = await findMatches(app);
	assert.equal(remaining.rows.length, 1);
	best.content = best.content.replace('10.1234/one', '10.1234/different');
	await assert.rejects(applyMatch(app, remaining, remaining.options[0].candidate, remaining.rows), /再検索/);
	assert.equal(b.content, before);
	app.metadataCache.resolvedLinks = {};
	app.vault.trash = file => files.delete(file.path);
	await applyMatch(app, remaining, remaining.options[1].candidate, remaining.rows);
	assert.equal(await cleanPromotedRefs(app, () => true), 1);
	assert.ok(!files.has(ref.path));
});

test('similar title can point to a DOI ref and later promote to a meta without losing the original citation', async () => {
	const { findMatches, applyMatch } = load(new URL('../src/references/match.ts', import.meta.url));
	const { resolveReferences } = load(new URL('../src/references/unresolved.ts', import.meta.url));
	const { cleanPromotedRefs } = load(new URL('../src/references/cleanup.ts', import.meta.url));
	const { app, note, files } = citationVault();
	const path = '99_refs/(ref)Old';
	const title = '脳の情報処理と神経回路の発達';
	const key = 'text:' + title;
	note(path + '.md', { title, citation: title, papedian_key: key }, '# Notes');
	const dest = note('99_refs/(ref)New.md', { title: '脳の情報処理と神経回路の発展', Doi: '10.1234/new', papedian_key: '10.1234/new' });
	const row = '- ［1］ [[' + path + ']] · ' + title + ' <!-- papedian-path ' + encodeURIComponent(path) + ' --> <!-- papedian-ref ' + encodeURIComponent(key) + ' unresolved -->';
	const source = note('01_meta/Source.md', {}, '# References\n' + row);
	const [group] = await findMatches(app);
	assert.equal(group.options[0].candidate.file, dest);
	await applyMatch(app, group, group.options[0].candidate, group.rows);
	assert.ok(source.content.includes('[[99_refs/(ref)New]]'));
	assert.ok(source.content.includes('10.1234%2Fnew unresolved -->'));
	app.metadataCache.resolvedLinks = { [source.path]: { [dest.path]: 1 } };
	app.metadataCache.unresolvedLinks = {};
	app.vault.trash = file => files.delete(file.path);
	assert.equal(await cleanPromotedRefs(app, () => true), 1);
	assert.ok(!files.has(path + '.md'));
	assert.ok(files.has(dest.path));
	note('01_meta/Acquired.md', { Doi: '10.1234/new' });
	await resolveReferences(app);
	assert.ok(source.content.includes('[[01_meta/Acquired]] · ' + title));
});

test('file creation races reuse matching references and suffix other papers without overwriting', async () => {
	const { saveReferences } = load(new URL('../src/references/save.ts', import.meta.url));
	for (const mode of ['same', 'other', 'holding', 'permission']) {
		const { app, note, files } = citationVault();
		const source = note('01_meta/Source.md', {});
		const doi = '10.1234/this';
		const base = '99_refs/(ref)Paper';
		let calls = 0;
		app.vault.createFolder = () => { throw new Error('Folder already exists'); };
		app.vault.adapter = { stat: () => ({ type: 'folder' }) };
		app.vault.create = (path, content) => {
			calls++;
			if (mode === 'permission') throw new Error('Permission denied');
			if (calls === 1) {
				const existing = mode === 'same' ? doi : '10.1234/other';
				note(path, { Doi: existing, papedian_key: existing }, 'Keep my notes');
				throw new Error('File already exists.');
			}
			assert.ok(!files.has(path));
			const file = new TFile(path, content);
			files.set(path, file);
			return file;
		};
		const save = () => saveReferences(app, source, undefined, [{ number: '1', text: 'Paper', doi }],
			mode === 'holding' ? new Map([[doi, 'create']]) : undefined);
		if (mode === 'permission') {
			await assert.rejects(save(), /Permission denied/);
			assert.equal(calls, 1);
			continue;
		}
		await save();
		assert.ok(files.get(base + '.md').content.endsWith('Keep my notes'));
		assert.equal(calls, mode === 'same' ? 1 : 2);
		assert.ok(source.content.includes('[[' + base + (mode === 'same' ? '' : ' (2)')));
		const saved = source.content;
		await save();
		assert.equal(source.content, saved);
	}
});

test('graph highlight targets an escaped full path, keeps other nodes and restores user edits', () => {
	const { highlightFile, withoutHighlight } = load(new URL('../src/graph/highlight.ts', import.meta.url));
	const original = { search: 'path:"01_meta/"', showOrphans: false, showAttachments: false,
		colorGroups: [{ query: 'tag:#user', color: { a: 1, rgb: 100 } }] };
	const file = { path: '02_assets/A (B)/A+B[1].pdf', extension: 'pdf' };
	const { highlight, options } = highlightFile(original, file);
	const current = { ...original, ...options };
	const pattern = new RegExp(current.colorGroups[0].query.slice(6, -1));
	assert.ok(pattern.test(file.path));
	assert.ok(!pattern.test('other/' + file.path));
	assert.ok(current.search.includes(' OR '));
	assert.equal(current.showAttachments, true);
	assert.equal(current.showOrphans, true);
	assert.deepEqual(withoutHighlight(current, highlight), original);
	assert.equal(withoutHighlight({ ...current, search: 'tag:#edited' }, highlight).search, 'tag:#edited');
});

test('native graph history captures stable changes, excludes temporary highlighting and keeps 30 entries', t => {
	const { registerGraphLibrary, beforeGraphChange } = load(new URL('../src/graph/history.ts', import.meta.url));
	const { highlightFile } = load(new URL('../src/graph/highlight.ts', import.meta.url));
	let tick;
	t.mock.method(globalThis.window, 'setInterval', callback => { tick = callback; return 1; });
	const options = { search: 'first', colorGroups: [], scale: 2 };
	const view = { getViewType: () => 'graph', dataEngine: { getOptions: () => options } };
	const plugin = { settings: {}, app: { workspace: { getActiveViewOfType: () => view } },
		addMenuCommand() {}, registerInterval() {}, async saveSettings() {} };
	registerGraphLibrary(plugin, () => {});
	tick();
	tick();
	const history = plugin.settings.graphHistory;
	assert.equal(history.length, 1);
	const next = highlightFile(options, { path: 'A.md', extension: 'md' });
	plugin.settings.graphHighlight = next.highlight;
	Object.assign(options, next.options);
	tick();
	tick();
	assert.equal(history.length, 1);
	const base = beforeGraphChange(plugin, options);
	assert.equal(base.search, 'first');
	assert.equal(base.colorGroups.length, 0);
	Object.assign(options, base);
	for (let i = 1; i <= 35; i++) {
		options.search = 'filter ' + i;
		tick();
		tick();
	}
	assert.equal(history.length, 30);
	assert.equal(history[0].options.search, 'filter 35');
	assert.equal(history.at(-1).options.search, 'filter 6');
	assert.equal(history[0].options.scale, undefined);
});

test('named graph settings survive reload and restore the previous filter, colors and generated groups', async t => {
	const { registerGraphLibrary } = load(new URL('../src/graph/history.ts', import.meta.url));
	t.mock.method(globalThis.window, 'setInterval', () => 1);
	const group = { query: '[year:2001]', color: { rgb: 123, a: 1 } };
	const options = { search: 'path:"01_meta/"', colorGroups: [group], showArrow: true, scale: 1 };
	const original = structuredClone(options);
	const view = { dataEngine: { getOptions: () => options, setOptions: changes => Object.assign(options, changes) }, onOptionsChange() {} };
	const buttons = new Map();
	const commands = new Map();
	let modal;
	let saved;
	const plugin = {
		app: { workspace: { getActiveViewOfType: () => null, getLeavesOfType: () => [{ view }], revealLeaf() {} } },
		settings: { yearGroups: [group] }, addMenuCommand(c) { commands.set(c.id, c.callback); }, registerInterval() {},
		async saveSettings() { saved = structuredClone(this.settings); },
	};
	registerGraphLibrary(plugin, value => { modal = value; });
	const open = async () => {
		commands.get('graph-settings-history')();
		modal.titleEl = { setText() {} };
		modal.contentEl = { createEl() {}, setText(text) { assert.fail(text); } };
		modal.close = () => {};
		await modal.onOpen();
	};
	api.Notice = class {};
	api.Setting = class {
		setName() { return this; }
		setDesc() { return this; }
		addText(fn) { fn({ setPlaceholder() { return this; }, onChange(cb) { cb('My graph'); } }); return this; }
		addButton(fn) {
			let label;
			fn({ setButtonText(text) { label = text; return this; }, setCta() { return this; },
				onClick(cb) { buttons.set(label, cb); } });
			return this;
		}
	};
	try {
		await open();
		await buttons.get('保存')();
		assert.equal(saved.graphPresets[0].name, 'My graph');
		plugin.settings = { ...saved, yearGroups: [] };
		Object.assign(options, { search: 'changed', colorGroups: [], showArrow: false, scale: 5 });
		await open();
		await buttons.get('呼び出す')();
		assert.deepEqual(options, { ...original, scale: 5 });
		assert.deepEqual(saved.yearGroups, [group]);
		assert.equal(saved.graphHistory[0].options.search, 'changed');
	} finally { delete api.Setting; delete api.Notice; }
});

test('left sidebar follows the active file, direct meta links and sibling assets without guessing ambiguous notes', () => {
	api.ItemView = class {};
	api.TFolder = class { constructor(children) { this.children = children; } };
	const { paperOwners, relatedFiles } = load(new URL('../src/paper-sidebar.ts', import.meta.url));
	const { app, files, note } = citationVault();
	function add(path) {
		const file = note(path, {});
		file.name = path.split('/').at(-1);
		file.basename = file.name.replace(/\.[^.]+$/, '');
		file.extension = path.split('.').at(-1);
		return file;
	}
	const owner = add('01_meta/(meta)Different name.md');
	const other = add('01_meta/(meta)Other.md');
	const pdf = add('02_assets/A/A.pdf');
	const translation = add('02_assets/A/(translate)A.md');
	const figure = add('02_assets/A/figures/chart.png');
	const unrelated = add('02_assets/B/A.pdf');
	const ref = add('99_refs/(ref)Book.md');
	files.set('02_assets/A', new api.TFolder([pdf, translation, new api.TFolder([figure])]));
	app.metadataCache.resolvedLinks = {
		[owner.path]: { [pdf.path]: 1, [translation.path]: 1, [other.path]: 1, [ref.path]: 1, '01_meta/Missing.md': 1 },
	};
	for (const active of [owner, pdf, translation, figure]) {
		assert.deepEqual(paperOwners(app, active), [owner]);
		const result = relatedFiles(app, owner, active);
		assert.deepEqual(result.papers, [other]);
		assert.deepEqual(new Set(result.assets), new Set([pdf, translation, figure]));
	}
	assert.deepEqual(paperOwners(app, unrelated), []);
	assert.deepEqual(paperOwners(app, ref), []);
	app.metadataCache.resolvedLinks[other.path] = { [pdf.path]: 1 };
	assert.deepEqual(paperOwners(app, pdf), [owner, other]);
	assert.deepEqual(paperOwners(app, translation), [owner]);
	const fallback = add('01_meta/(meta)B.md');
	assert.deepEqual(paperOwners(app, unrelated), [fallback]);
});

test('unindexed citation can be repaired once and later promoted from a relative Markdown link', async () => {
	const { inspectCitationLinks, repairCitationLinks } = load(new URL('../src/references/audit.ts', import.meta.url));
	const { resolveReferences } = load(new URL('../src/references/unresolved.ts', import.meta.url));
	const { app, note } = citationVault();
	const path = '99_refs/(ref)Old  title';
	const key = '10.1234/old';
	const row = '- ［1］ [[' + path + '|Label]] · Citation <!-- papedian-path ' + encodeURIComponent(path) +
		' --> <!-- papedian-ref ' + encodeURIComponent(key) + ' unresolved -->';
	const source = note('01_meta/sub/Source.md', {}, '# References\n' + row);
	const target = note(path + '.md', { papedian_key: key, Doi: key, citation: 'Citation' }, '# Notes\n');
	app.metadataCache.resolvedLinks = { [source.path]: {} };
	app.metadataCache.unresolvedLinks = {};
	const review = await inspectCitationLinks(app);
	assert.equal(review.length, 1);
	assert.equal(await repairCitationLinks(app, review), 1);
	const relative = '../../99_refs/%28ref%29Old%20%20title.md';
	assert.ok(source.content.includes('[Label](<' + relative + '>)'));
	assert.equal((await inspectCitationLinks(app))[0].replacement, undefined);
	app.metadataCache.resolvedLinks[source.path][target.path] = 1;
	assert.deepEqual(await inspectCitationLinks(app), []);
	app.metadataCache.getFileCache = () => ({ links: [{ link: relative }] });
	note('01_meta/Acquired.md', { Doi: key });
	await resolveReferences(app);
	assert.ok(source.content.includes('[[01_meta/Acquired]]'));
});

test('orphan review protects unindexed markers, notes and links added after preview', async () => {
	const { retiredRefs, trashRetiredRefs } = load(new URL('../src/references/cleanup.ts', import.meta.url));
	const { app, note } = citationVault();
	const key = '10.1234/orphan';
	const props = { papedian_key: key, Doi: key, citation: 'Citation' };
	const ref = note('99_refs/(ref)Orphan.md', props, '# Notes\n');
	note('99_refs/(ref)Memo.md', props, 'Private\n---\n# Notes\n');
	app.metadataCache.resolvedLinks = {};
	app.metadataCache.unresolvedLinks = {};
	const preview = await retiredRefs(app);
	assert.equal(preview.length, 1);
	assert.equal(preview[0].file, ref);
	assert.equal(preview[0].target, undefined);
	app.metadataCache.resolvedLinks = { 'Other.md': { [ref.path]: 1 } };
	assert.equal(await trashRetiredRefs(app, preview, () => true), 0);
	app.metadataCache.resolvedLinks = {};
	note('01_meta/Source.md', {}, '# References\n- ［1］ [[Old]] · Citation <!-- papedian-ref 10.1234%2Forphan unresolved -->');
	assert.equal((await retiredRefs(app)).length, 0);
});

test('reimport of a manually linked citation does not create an orphan ref', async () => {
	const { saveReferences } = load(new URL('../src/references/save.ts', import.meta.url));
	const { app, note } = citationVault();
	const source = note('01_meta/Source.md', {}, '# References\n- ［1］ [[Manual]] · Paper <!-- papedian-ref 10.1234%2Fpaper linked -->');
	assert.equal(await saveReferences(app, source, undefined, [{ number: '1', text: 'Paper', doi: '10.1234/paper' }]), false);
});

test('DOI-less refs are checked against the normalized citation and graph index', async () => {
	const { inspectCitationLinks, repairCitationLinks } = load(new URL('../src/references/audit.ts', import.meta.url));
	const { app, note } = citationVault();
	const path = '99_refs/(ref)Book';
	const key = 'text:some book';
	const source = note('01_meta/Source.md', {}, '# References\n- ［1］ [[' + path + '|Book]] · Some book <!-- papedian-path ' +
		encodeURIComponent(path) + ' --> <!-- papedian-ref ' + encodeURIComponent(key) + ' unresolved -->');
	const target = note(path + '.md', { papedian_key: key, citation: 'Some  Book' }, '# Notes\n');
	app.metadataCache.resolvedLinks = { [source.path]: {} };
	const review = await inspectCitationLinks(app);
	assert.equal(review[0].to, target.path);
	app.metadataCache.resolvedLinks[source.path][target.path] = 1;
	assert.equal(await repairCitationLinks(app, review), 0);
	assert.deepEqual(await inspectCitationLinks(app), []);
});

test('command menu groups interleaved commands, filters by genre and label, and rechecks availability', async () => {
	const { groupCommands, runCommand } = load(new URL('../src/command-menu.ts', import.meta.url));
	let available = false;
	const calls = [];
	const commands = [
		{ name: '【補完・修復】DOI を照合する', callback: async () => { calls.push('match'); } },
		{ name: '【論文の追加】原本を選ぶ', callback: () => calls.push('add') },
		{ name: '【補完・修復】リンクを補う', checkCallback: checking => {
			if (available && !checking) calls.push('repair');
			return available;
		} },
	];
	const groups = groupCommands(commands, '');
	assert.deepEqual([...groups.keys()], ['補完・修復', '論文の追加']);
	assert.deepEqual(groups.get('補完・修復').map(item => item.label), ['DOI を照合する', 'リンクを補う']);
	assert.equal(groups.get('補完・修復')[1].enabled, false);
	assert.equal(groupCommands(commands, '修復　ｄｏｉ').get('補完・修復').length, 1);
	assert.equal(groupCommands(commands, '追加 DOI').size, 0);
	available = true;
	const repair = groupCommands(commands, 'リンク').get('補完・修復')[0];
	assert.equal(repair.enabled, true);
	assert.deepEqual(calls, []);
	available = false;
	assert.equal(await runCommand(repair.command), false);
	available = true;
	assert.equal(await runCommand(repair.command), true);
	assert.equal(await runCommand(commands[0]), true);
	assert.deepEqual(calls, ['repair', 'match']);
});

test('cluster centers follow visible nodes during pan and zoom', () => {
	const { clusterCenters } = load(new URL('../src/graph/clusters.ts', import.meta.url));
	const a = { x: -5, y: 0 }, b = { x: 5, y: 5 };
	const groups = new Map([['クラゲ', [a, b]], ['睡眠', [a]], ['トカゲ', [{ x: NaN, y: 2 }]]]);
	const viewport = { left: -10, right: 10, top: -10, bottom: 10 };
	const all = clusterCenters(groups, viewport, 800, 400);
	assert.deepEqual(all.get('クラゲ'), { x: 400, y: 250 });
	assert.deepEqual(all.get('睡眠'), { x: 200, y: 200 });
	assert.ok(!all.has('トカゲ'));
	const zoom = clusterCenters(groups, { ...viewport, left: 0 }, 800, 400);
	assert.deepEqual(zoom.get('クラゲ'), { x: 400, y: 300 });
	assert.ok(!zoom.has('睡眠'));
	assert.equal(clusterCenters(groups, undefined, 800, 400).size, 0);
	assert.equal(clusterCenters(groups, { ...viewport, top: 10 }, 800, 400).size, 0);
});

test('old zoom and manual modes load as viewport selection, shared descendants still roll up and cycles are rejected', () => {
	const { defaultClusters, checkedConfig, resolveTopics, topicIndex } = load(new URL('../src/graph/topics.ts', import.meta.url));
	const topic = (name, parents = []) => ({ name, id: name, tags: [name], parents, checked: true });
	const c = checkedConfig({ ...defaultClusters(), topics: [
		topic('生物種'), topic('クラゲ', ['生物種']), topic('鉢虫綱', ['クラゲ']), topic('ミズクラゲ', ['鉢虫綱']),
		topic('行動'), topic('高次機能'), topic('睡眠', ['行動', '高次機能']),
	] });
	const old = { ...c, auto: false, zoom: true, thresholds: [2], ancestors: true, relations: true };
	assert.deepEqual(checkedConfig(old), c);
	assert.equal(old.zoom, true);
	const names = () => resolveTopics(['#ミズクラゲ', '#睡眠'], topicIndex(c));
	assert.deepEqual(new Set(names()), new Set(['生物種', 'クラゲ', '鉢虫綱', 'ミズクラゲ', '睡眠', '行動', '高次機能']));
	c.topics[4].checked = false;
	assert.deepEqual(resolveTopics(['#睡眠'], topicIndex(c)), ['睡眠', '高次機能']);
	assert.deepEqual(resolveTopics(['#cluster/未定義', '#無関係'], topicIndex(c)), ['cluster/未定義', '無関係']);
	c.topics[0].parents = ['ミズクラゲ'];
	assert.throws(() => checkedConfig(c), /循環/);
});

test('graph files migrate legacy snapshots once, preserve simultaneous saves and detect stale classification edits', async () => {
	const { GraphFiles } = load(new URL('../src/graph/files.ts', import.meta.url));
	const { defaultClusters } = load(new URL('../src/graph/topics.ts', import.meta.url));
	const files = new Map();
	const dirs = new Set();
	const vault = { configDir: '.custom', adapter: {
		exists: path => dirs.has(path) || files.has(path),
		mkdir: path => dirs.add(path),
		list: path => ({ files: [...files.keys()].filter(p => p.startsWith(path + '/')) }),
		read: path => files.get(path),
		write: (path, body) => { assert.ok(!files.has(path)); files.set(path, body); },
		stat: path => files.has(path) ? { type: 'file', mtime: 123 } : null,
		trashLocal: path => files.delete(path),
	} };
	const a = new GraphFiles(vault), b = new GraphFiles(vault);
	const entry = { time: 100, options: { colorGroups: [], search: 'A' }, generated: [] };
	const legacy = JSON.stringify({ version: 1, ...entry });
	files.set('papedian-graph.json', legacy);
	const settings = { graphPresets: [{ ...entry, name: '../名前' }], graphHistory: [entry], basePresetInitialized: true };
	await a.migrate(settings);
	await b.migrate(settings);
	assert.equal(files.size, 4);
	assert.equal((await a.read('shared'))[0].options.search, 'A');
	const clusters = defaultClusters();
	await a.saveClusters(clusters);
	await assert.rejects(b.saveClusters(clusters), /別の端末/);
	assert.deepEqual(await b.loadClusters(), clusters);
	const next = { ...entry, time: 200, name: '../名前', clusters, showClusters: true };
	await Promise.all([a.save('presets', next), b.save('presets', { ...next })]);
	const all = await a.read('presets');
	assert.equal(all.length, 3);
	assert.deepEqual(all[0].clusters, clusters);
	assert.equal(all[0].showClusters, true);
	await a.remove(all[0]);
	assert.equal((await b.read('presets')).length, 2);
	assert.equal(files.get('papedian-graph.json'), legacy);
	const fresh = {};
	await a.migrate(fresh);
	assert.equal(fresh.basePresetInitialized, true);
	await b.migrate({});
	const bases = (await a.read('presets')).filter(item => item.name === 'base');
	assert.equal(bases.length, 1);
	assert.equal(bases[0].options.search, '-file:"(translate)" ');
	assert.equal(bases[0].options.showAttachments, false);
	assert.equal(bases[0].showClusters, false);
	await a.remove(bases[0]);
	await b.migrate(fresh);
	assert.equal((await b.read('presets')).length, 2);
	await a.migrate({ graphPresets: [{ ...entry, name: 'base' }] });
	const preserved = (await b.read('presets')).filter(item => item.name === 'base');
	assert.deepEqual(preserved.map(item => item.options.search), ['A']);
	assert.ok([...files.keys()].slice(1).every(path => /^\.custom\/papedian-graph\/\w+\/\d{13}-[a-f0-9]{32}\.json$/.test(path)));
});

test('tag picker counts each meta once, excluding references and folding case', () => {
	const { vaultTags } = load(new URL('../src/graph/tag-picker.ts', import.meta.url));
	const { app, note } = citationVault();
	note('01_meta/A.md', {});
	note('99_refs/(ref)B.md', {});
	note('Daily.md', {});
	const tags = {
		'01_meta/A.md': ['#Sleep', '#sleep', '#クラゲ'],
		'99_refs/(ref)B.md': ['#sleep'],
		'Daily.md': ['#sleep', '#実験'],
	};
	app.metadataCache.getFileCache = file => tags[file.path];
	api.getAllTags = cache => cache;
	try {
		assert.deepEqual(vaultTags(app), [{ tag: 'Sleep', count: 1 }, { tag: 'クラゲ', count: 1 }, { tag: '実験', count: 0 }]);
	} finally { delete api.getAllTags; }
});

test('adding selected tags respects existing topics, parent choice and aliases without modifying the original', () => {
	const { addTagTopics } = load(new URL('../src/graph/tag-picker.ts', import.meta.url));
	const { checkedConfig, defaultClusters, resolveTopics, topicIndex } = load(new URL('../src/graph/topics.ts', import.meta.url));
	const original = [
		{ id: 'p', name: '行動', parents: [], tags: [], checked: true },
		{ id: 's', name: '睡眠', parents: ['p'], tags: ['sleep'], checked: true },
	];
	const topics = addTagTopics(original, ['Sleep', '睡眠', '遊泳', 'cluster/遊泳', '観察/潜水'], 'p');
	assert.equal(topics.length, 5);
	assert.deepEqual(original[1].tags, ['sleep']);
	assert.deepEqual(topics[1].tags, ['sleep', '睡眠']);
	assert.equal(topics[1].id, 's');
	assert.deepEqual(topics[2].tags, ['遊泳']);
	assert.equal(topics[3].name, 'cluster/遊泳');
	assert.deepEqual(topics[2].parents, ['p']);
	assert.equal(topics[4].name, '観察/潜水');
	const c = checkedConfig({ ...defaultClusters(), topics });
	assert.deepEqual(resolveTopics(['#睡眠', '#遊泳'], topicIndex(c)), ['睡眠', '遊泳', '行動']);
	assert.deepEqual(addTagTopics(topics, ['遊泳', '睡眠'], ''), topics);
});

test('labels avoid unrelated graph nodes and earlier labels and retain a stable offset while panning', () => {
	const { LabelLayout } = load(new URL('../src/graph/label-layout.ts', import.meta.url));
	const layout = new LabelLayout();
	const view = { left: 0, top: 0, right: 800, bottom: 600 };
	const center = { x: 400, y: 300 };
	const obstacle = { x: 400, y: 268 };
	layout.reset([center, obstacle], view, 800, 600);
	const a = layout.place(center, 96, 32);
	assert.equal(a.crowded, false);
	for (const p of [center, obstacle]) {
		assert.ok(Math.abs(a.x - p.x) > 48 + 8 || Math.abs(a.y - p.y) > 16 + 8);
	}
	const b = layout.place(center, 96, 32);
	assert.equal(b.crowded, false);
	assert.ok(Math.abs(a.x - b.x) >= 96 || Math.abs(a.y - b.y) >= 32);
	layout.reset([center, obstacle], { ...view, left: 8, right: 808 }, 800, 600);
	const moved = layout.place({ x: 392, y: 300 }, 96, 32, a);
	assert.equal(moved.x, a.x - 8);
	assert.equal(moved.y, a.y);
});

test('crowded labels stay inside the viewport and report when dots cannot be avoided', () => {
	const { LabelLayout } = load(new URL('../src/graph/label-layout.ts', import.meta.url));
	const layout = new LabelLayout();
	const view = { left: 0, top: 0, right: 100, bottom: 50 };
	const dot = { x: 50, y: 25, getSize: () => 60 };
	layout.reset([dot], view, 100, 50);
	const a = layout.place(dot, 80, 32);
	assert.equal(a.crowded, true);
	assert.ok(a.x >= 40 && a.x <= 60 && a.y >= 16 && a.y <= 34);
	layout.reset([], view, 100, 50);
	assert.equal(layout.place(dot, 80, 32, a).crowded, false);
});

test('three cluster modes keep tag hierarchy and normalize old snapshots without editing them', () => {
	const { defaultClusters, checkedConfig, topicIndex } = load(new URL('../src/graph/topics.ts', import.meta.url));
	const { paperLabels } = load(new URL('../src/graph/cluster-source.ts', import.meta.url));
	const c = defaultClusters();
	const index = topicIndex(c);
	const paper = { Author: ['Ito', 'Abe', 'Ito'], method: 'Video' };
	const labels = source => paperLabels(source, ['#睡眠', '#cluster/行動'], paper, index);
	assert.deepEqual(labels('mixed'), ['#睡眠', '#cluster/行動', 'Ito', 'Abe']);
	assert.deepEqual(labels('author'), ['Ito', 'Abe']);
	assert.deepEqual(labels('topics'), ['睡眠', 'cluster/行動']);
	const old = { ...c, source: 'hybrid', authorZoom: 2 };
	assert.deepEqual(checkedConfig(old), c);
	assert.equal(old.authorZoom, 2);
	assert.equal(checkedConfig({ ...c, source: 'property', property: 'method' }).source, 'mixed');
	assert.equal(checkedConfig({ ...c, source: 'property', property: 'author' }).source, 'author');
	assert.equal(checkedConfig({ ...c, source: 'property', property: 'tags' }).source, 'topics');
	assert.throws(() => checkedConfig({ ...c, source: 'unknown' }));
});

test('node colors use the label palette, split coauthors and leave the native graph untouched', () => {
	const { members, clusterColor, paintNodes } = load(new URL('../src/graph/cluster-source.ts', import.meta.url));
	const { defaultClusters, topicIndex } = load(new URL('../src/graph/topics.ts', import.meta.url));
	const { app, note } = citationVault();
	note('01_meta/A.md', {});
	app.metadataCache.getFileCache = () => ({ frontmatter: { author: ['Abe', 'Ito'] } });
	const node = { id: '01_meta/A.md', x: 25, y: 30, getSize: () => 10 };
	const c = defaultClusters();
	const index = topicIndex(c);
	const { VisibleGroups } = load(new URL('../src/graph/visible-groups.ts', import.meta.url));
	const visible = new VisibleGroups();
	const { groups } = members(app, [node], index, 'author');
	const view = { top: 0, left: 0, bottom: 50, right: 100 };
	visible.reset(groups, 1);
	visible.update(view, 8, 1, true);
	const { colors } = visible;
	assert.deepEqual(colors.get(node), [clusterColor('Abe'), clusterColor('Ito')]);
	const arcs = [];
	const ctx = { canvas: { width: 200, height: 100 }, beginPath() {}, moveTo() {}, fill() {},
		arc(...args) { arcs.push(args); } };
	paintNodes(ctx, colors, { top: 0, left: 0, bottom: 50, right: 100 }, 0.5);
	assert.equal(arcs.length, 2);
	assert.deepEqual(arcs[0].slice(0, 3), [50, 60, 9]);
	assert.equal(arcs[0][4] - arcs[0][3], Math.PI);
	assert.equal(arcs[0][4], arcs[1][3]);
	visible.reset(groups, 1);
	visible.update(view, 8, 1, false);
	assert.equal(visible.colors.size, 0);
	assert.deepEqual(Object.keys(node), ['id', 'x', 'y', 'getSize']);
});

test('viewport ranking combines tags and authors, drops singletons and recolors after a pan', () => {
	const { VisibleGroups } = load(new URL('../src/graph/visible-groups.ts', import.meta.url));
	const { clusterColor } = load(new URL('../src/graph/cluster-source.ts', import.meta.url));
	const nodes = [0, 1, 2, 3, 11, 12, 13, 14, 15].map(x => ({ x, y: 0 }));
	const visible = new VisibleGroups();
	visible.reset(new Map([
		['Ito', [nodes[0], ...nodes.slice(4)]],
		['#睡眠', nodes.slice(0, 4)],
		['Abe', nodes.slice(0, 3)],
		['#行動', nodes.slice(0, 2)],
	]), 2);
	const view = { left: 0, right: 9, top: -1, bottom: 1 };
	visible.update(view, 2, 2, true);
	assert.deepEqual([...visible.counts], [['#睡眠', 4], ['Abe', 3]]);
	assert.deepEqual(visible.colors.get(nodes[0]), [clusterColor('#睡眠'), clusterColor('Abe')]);
	visible.update({ ...view, left: 10, right: 20 }, 2, 2, true);
	assert.deepEqual([...visible.counts], [['Ito', 5]]);
	visible.update({ ...view, left: 14.5, right: 20 }, 2, 2, true);
	assert.equal(visible.colors.size, 0);
	assert.equal(visible.groups.size, 0);
	visible.update(view, 2, 2, true);
	assert.deepEqual([...visible.counts], [['#睡眠', 4], ['Abe', 3]]);
	nodes[0].x = NaN;
	visible.update(view, 2, 2, true);
	assert.equal(visible.counts.get('#睡眠'), 3);
});

test('mixed groups roll up tags before counting papers, including shared parents and disabled branches', () => {
	const { members, minimumPapers } = load(new URL('../src/graph/cluster-source.ts', import.meta.url));
	const { defaultClusters, checkedConfig, topicIndex } = load(new URL('../src/graph/topics.ts', import.meta.url));
	const topic = (id, parents = [], tags = [], checked = true) => ({ id, name: id, parents, tags, checked });
	const c = checkedConfig({ ...defaultClusters(), topics: [
		topic('生物種'), topic('クラゲ', ['生物種'], ['ミズクラゲ', 'アカクラゲ']),
		topic('対象外', [], ['無視'], false),
	] });
	const { app, note } = citationVault();
	note('01_meta/A.md', {});
	note('99_refs/B.md', {});
	app.metadataCache.getFileCache = () => ({ frontmatter: { author: ['Ito', 'ito', 'Abe'] } });
	api.getAllTags = () => ['#アカクラゲ', '#ミズクラゲ', '#無視', '#睡眠', '#睡眠'];
	const nodes = [{ id: '01_meta/A.md' }, { id: '99_refs/B.md' }, { id: '01_meta/A.md' }];
	try {
		const { groups: wide, refs } = members(app, nodes, topicIndex(c), 'mixed');
		assert.equal(refs.get('#生物種').length, 1);
		assert.equal(wide.get('#生物種').length, 1);
		assert.equal(wide.get('#睡眠').length, 1);
		assert.equal(wide.get('Ito').length, 1);
		assert.ok(!wide.has('#無視') && !wide.has('#ミズクラゲ'));
		const { groups: detail } = members(app, nodes, topicIndex(c), 'mixed');
		assert.equal(detail.get('#クラゲ').length, 1);
		assert.equal(detail.get('#生物種').length, 1);
	} finally { delete api.getAllTags; }
	assert.equal(minimumPapers(c), 2);
	assert.throws(() => checkedConfig({ ...c, labelLimit: 0 }), /表示上限/);
	assert.throws(() => checkedConfig({ ...c, minPapers: -1 }), /最少論文数/);
});

test('visible label cutoffs retain tied labels, and reset clears stale overlays', () => {
	const { VisibleGroups } = load(new URL('../src/graph/visible-groups.ts', import.meta.url));
	const visible = new VisibleGroups();
	const a = { x: 0, y: 0 }, b = { x: 2, y: 0 };
	visible.reset(new Map([['B', [b]], ['A', [a]]]), 1);
	const view = { left: 1, right: 3, top: -1, bottom: 1 };
	visible.update(view, 1, 1, true);
	visible.update({ ...view, left: -1 }, 1, 1, true);
	assert.deepEqual([...visible.groups.keys()], ['B']);
	visible.update({ ...view, left: -1, right: 1 }, 1, 1, true);
	assert.deepEqual([...visible.groups.keys()], ['A']);
	visible.reset(new Map(), 1);
	visible.update(view, 1, 1, true);
	assert.equal(visible.counts.size + visible.colors.size + visible.groups.size, 0);
});

test('refs follow colors and lines without affecting rank, thresholds, spelling or label centers', () => {
	const { members, clusterColor } = load(new URL('../src/graph/cluster-source.ts', import.meta.url));
	const { VisibleGroups } = load(new URL('../src/graph/visible-groups.ts', import.meta.url));
	const { clusterCenters } = load(new URL('../src/graph/clusters.ts', import.meta.url));
	const { defaultClusters, topicIndex } = load(new URL('../src/graph/topics.ts', import.meta.url));
	const { app, note } = citationVault();
	const paths = ['99_refs/(ref)C.md', '03_refs/(ref)D.md', '01_meta/A.md', '99_refs/(meta)B.md'];
	const nodes = paths.map((id, i) => {
		note(id, {});
		return { id, x: [90, 80, 10, 30][i], y: 20 };
	});
	app.metadataCache.getFileCache = file => ({ frontmatter: { author: [
		['ito', 'Solo', 'RefOnly'], ['Solo'], ['Ito', 'Solo'], ['Ito'],
	][paths.indexOf(file.path)] }, tags: ['#睡眠'] });
	api.getAllTags = cache => cache.tags;
	try {
		const { groups, refs } = members(app, nodes, topicIndex(defaultClusters()), 'mixed');
		assert.ok(!groups.has('RefOnly') && !groups.has('ito'));
		const visible = new VisibleGroups();
		visible.reset(groups, 2, refs);
		const view = { left: 0, right: 100, top: 0, bottom: 100 };
		visible.update(view, 8, 2, true);
		assert.deepEqual([...visible.counts], [['#睡眠', 2], ['Ito', 2]]);
		assert.deepEqual(clusterCenters(visible.groups, view, 100, 100).get('Ito'), { x: 20, y: 20 });
		assert.deepEqual(visible.colors.get(nodes[0]), [clusterColor('#睡眠'), clusterColor('Ito')]);
		assert.deepEqual(visible.linked.get('Ito'), [nodes[2], nodes[3], nodes[0]]);
		visible.update({ ...view, left: 25 }, 8, 2, true);
		assert.equal(visible.groups.size + visible.colors.size + visible.linked.size, 0);
	} finally { delete api.getAllTags; }
});

test('topic names match tags implicitly at the selected level, even without manual tag aliases', () => {
	const { defaultClusters, topicIndex, resolveTopics } = load(new URL('../src/graph/topics.ts', import.meta.url));
	const { paperLabels } = load(new URL('../src/graph/cluster-source.ts', import.meta.url));
	const c = defaultClusters();
	c.topics = [
		{ id: 'p', name: '生物種', parents: [], tags: [], checked: true },
		{ id: 'j', name: 'Jellyfish', parents: ['p'], tags: [], checked: true },
	];
	assert.deepEqual(resolveTopics(['#jellyfish'], topicIndex(c)), ['Jellyfish', '生物種']);
	assert.deepEqual(resolveTopics(['#JELLYFISH'], topicIndex(c)), ['Jellyfish', '生物種']);
	assert.deepEqual(paperLabels('mixed', ['#jellyfish'], {}, topicIndex(c)), ['#Jellyfish', '#生物種']);
	c.topics[0].checked = false;
	assert.deepEqual(paperLabels('mixed', ['#jellyfish'], {}, topicIndex(c)), []);
	assert.deepEqual(c.topics[1].tags, []);
});

test('a real primary tag groups synonyms once and preserves parent and child relationships', () => {
	const { addTagTopics } = load(new URL('../src/graph/tag-picker.ts', import.meta.url));
	const { mergeAliases } = load(new URL('../src/graph/tag-aliases.ts', import.meta.url));
	const { defaultClusters, topicIndex, resolveTopics, checkedConfig } = load(new URL('../src/graph/topics.ts', import.meta.url));
	const original = addTagTopics([], ['ミズクラゲ', 'moon_jellyfish', '鉢虫綱', '観察'], '');
	original[1].parents = [original[2].id];
	original[3].parents = [original[1].id];
	const topics = mergeAliases(original, { ...original[0], tags: ['moon_jellyfish', 'Aurelia_aurita'] });
	assert.equal(topics.length, 3);
	assert.deepEqual(topics[0].parents, [original[2].id]);
	assert.deepEqual(topics[2].parents, [original[0].id]);
	const index = topicIndex({ ...defaultClusters(), topics });
	for (const tag of ['#MOON_JELLYFISH', '#ミズクラゲ', '#Aurelia_aurita'])
		assert.deepEqual(resolveTopics([tag], index), ['ミズクラゲ', '鉢虫綱']);
	assert.deepEqual(resolveTopics(['#moon_jellyfish', '#ミズクラゲ', '#Aurelia_aurita'], index), ['ミズクラゲ', '鉢虫綱']);
	assert.throws(() => mergeAliases(topics, { ...topics[0], tags: ['鉢虫綱'] }), /循環/);
	const old = { ...defaultClusters(), auto: true, topics: [{ ...original[0], name: '表示名', tags: ['moon_jellyfish'] }] };
	assert.equal(checkedConfig(old).topics[0].name, 'moon_jellyfish');
});

test('child picker combines vault tags and saved topics, preserving aliases and other parents', () => {
	const { hierarchyChoices, addTagTopics } = load(new URL('../src/graph/tag-picker.ts', import.meta.url));
	const original = [
		{ id: 'root', name: '研究', tags: [], parents: [], checked: true },
		{ id: 'a', name: '行動', tags: [], parents: ['root'], checked: true },
		{ id: 'b', name: '高次機能', tags: [], parents: [], checked: true },
		{ id: 's', name: '睡眠', tags: ['sleep'], parents: ['b'], checked: true },
		{ id: 'm', name: '移動', tags: [], parents: ['a'], checked: true },
	];
	const tags = ['Sleep', '睡眠', '遊泳', '行動'].map(tag => ({ tag, count: 1 }));
	const choices = hierarchyChoices(tags, original, 'a');
	assert.deepEqual(choices.map(item => item.tag), ['高次機能', '睡眠', '遊泳']);
	assert.match(choices[1].text, /#sleep/);
	const next = addTagTopics(original, ['Sleep', '遊泳'], 'a');
	assert.deepEqual(next[3], { ...original[3], parents: ['b', 'a'] });
	assert.deepEqual(next[5].parents, ['a']);
	assert.deepEqual(original[3].parents, ['b']);
	assert.throws(() => addTagTopics(original, ['研究'], 'a'), /循環/);
});

test('vault tags can be parents and children in one operation without persisting unused tags', () => {
	const { parentOptions, includeParents } = load(new URL('../src/graph/parent-tags.ts', import.meta.url));
	const { addTagTopics, hierarchyChoices } = load(new URL('../src/graph/tag-picker.ts', import.meta.url));
	const { defaultClusters, topicIndex, resolveTopics } = load(new URL('../src/graph/topics.ts', import.meta.url));
	const tags = ['行動', '睡眠', '無関係'].map(tag => ({ tag, count: 1 }));
	const options = parentOptions([], tags);
	const id = options[0].id;
	const draft = includeParents([], options, [id]);
	assert.deepEqual(hierarchyChoices(tags, draft, id).map(row => row.tag), ['睡眠', '無関係']);
	const topics = addTagTopics(draft, ['睡眠'], id);
	assert.deepEqual(topics.map(t => t.name), ['行動', '睡眠']);
	assert.deepEqual(topics[1].parents, [id]);
	const config = { ...defaultClusters(), topics };
	assert.deepEqual(resolveTopics(['#睡眠'], topicIndex(config)), ['睡眠', '行動']);
	assert.deepEqual(parentOptions(topics, tags, id).map(t => t.name), ['無関係']);
	assert.deepEqual(includeParents([], options, []), []);
});

test('editing parents reuses saved aliases, hides descendants and supports multiple vault parents', () => {
	const { parentOptions, includeParents } = load(new URL('../src/graph/parent-tags.ts', import.meta.url));
	const topics = [
		{ id: 'a', name: 'クラゲ', tags: ['jellyfish'], parents: [], checked: true },
		{ id: 'b', name: '鉢虫綱', tags: [], parents: ['a'], checked: true },
		{ id: 'c', name: 'ミズクラゲ', tags: [], parents: ['b'], checked: true },
	];
	const tags = ['JELLYFISH', 'クラゲ', '生物種', '研究対象', 'ミズクラゲ'].map(tag => ({ tag }));
	const options = parentOptions(topics, tags, 'a');
	assert.deepEqual(options.map(t => t.name), ['生物種', '研究対象']);
	assert.equal(includeParents(topics, options, options.map(t => t.id)).length, 5);
	assert.equal(parentOptions(topics, tags, 'c').filter(t => t.id === 'a').length, 1);
	assert.equal(topics.length, 3);
});

test('tag text round trips multiple parents, disabled labels and aliases and rejects invalid indentation', () => {
	const { parseTagText, tagText } = load(new URL('../src/graph/tag-text.ts', import.meta.url));
	const topics = parseTagText('行動\n  #睡眠\n    REM\n高次機能\n  睡眠', []);
	topics[1].checked = false;
	topics[1].tags.push('sleep');
	assert.deepEqual(parseTagText(tagText(topics), topics), topics);
	assert.equal(topics[1].parents.length, 2);
	assert.throws(() => parseTagText('行動\n    睡眠', []), /2 行目/);
	assert.throws(() => parseTagText('A\n  B\n    C\n      B', []), /循環/);
});

test('automatic cleanup recovers orphaned copies with a linked DOI replacement or a unique meta', async () => {
	const { discoverPromotions, cleanPromotedRefs } = load(new URL('../src/references/cleanup.ts', import.meta.url));
	for (const meta of [false, true]) {
		const { app, note, files } = citationVault();
		const doi = '10.1234/paper';
		const props = { Doi: doi, papedian_key: doi, citation: 'old' };
		const old = note('99_refs/(ref)Old.md', props, '# Notes');
		const edited = note('99_refs/(ref)Edited.md', props, '# Notes\nkeep');
		const other = note('99_refs/(ref)Other.md', { ...props, tags: ['keep'] }, '# Notes');
		const target = note(meta ? '01_meta/(meta)New.md' : '99_refs/(ref)New.md', props, '# Notes');
		const path = target.path.slice(0, -3);
		const source = note('01_meta/Source.md', {}, '# References\n- ［1］ [[' + path + ']] · New <!-- papedian-path ' +
			encodeURIComponent(path) + ' --> <!-- papedian-ref 10.1234%2Fpaper ' + (meta ? 'linked' : 'unresolved') + ' -->');
		app.metadataCache.getFileCache = file => ({ frontmatter: JSON.parse(file.content.split('---')[1]) });
		app.metadataCache.resolvedLinks = { [source.path]: { [target.path]: 1 } };
		app.metadataCache.unresolvedLinks = {};
		app.vault.trash = (file, system) => { assert.equal(system, false); files.delete(file.path); };
		await discoverPromotions(app, () => true);
		assert.equal(await cleanPromotedRefs(app, () => true), 1);
		assert.ok(!files.has(old.path));
		for (const file of [edited, other, target, source]) assert.ok(files.has(file.path));
	}
});

test('visible tag branches refine within the limit, independent of zoom, and roll back on pan', () => {
	const { VisibleGroups } = load(new URL('../src/graph/visible-groups.ts', import.meta.url));
	const { parseTagText } = load(new URL('../src/graph/tag-text.ts', import.meta.url));
	const { defaultClusters, topicIndex, resolveTopics } = load(new URL('../src/graph/topics.ts', import.meta.url));
	const topics = parseTagText('クラゲ\n  鉢虫綱\n    ミズクラゲ\n    サカサクラゲ\n  箱虫綱\n    アンドンクラゲ', []);
	const c = { ...defaultClusters(), source: 'topics', topics };
	const index = topicIndex(c);
	assert.deepEqual(index, topicIndex({ ...c, zoom: true, auto: false }));
	const groups = new Map();
	let x = 0;
	for (const [tag, n] of [['ミズクラゲ', 1], ['サカサクラゲ', 2], ['アンドンクラゲ', 8], ['睡眠', 2], ['眼', 5]]) {
		const nodes = Array.from({ length: n }, () => ({ x: x++, y: 0 }));
		const names = resolveTopics(['#' + tag], index);
		for (const name of names.length ? names : [tag]) groups.set(name, [...groups.get(name) ?? [], ...nodes]);
	}
	const visible = new VisibleGroups();
	const view = { left: 0, right: 20, top: -1, bottom: 1 };
	for (const minimum of [1, 2]) {
		visible.reset(groups, minimum, new Map(), index.relations);
		visible.update(view, 3, minimum, true);
		assert.deepEqual([...visible.counts], [['アンドンクラゲ', 8], ['眼', 5], ['鉢虫綱', 3]]);
		visible.update({ ...view, left: 1 }, 3, minimum, true);
		assert.equal(visible.counts.get('サカサクラゲ'), 2);
		assert.ok(!visible.groups.has('鉢虫綱'));
		visible.update({ ...view, right: 0 }, 3, minimum, true);
		assert.deepEqual([...visible.counts], minimum === 1 ? [['ミズクラゲ', 1]] : []);
	}
});

test('shared descendants use a single label, independent authors remain eligible', () => {
	const { VisibleGroups } = load(new URL('../src/graph/visible-groups.ts', import.meta.url));
	const visible = new VisibleGroups();
	const nodes = [{ x: 1, y: 1 }, { x: 2, y: 2 }];
	const parents = new Map([['#睡眠', new Set(['#行動', '#高次機能'])]]);
	const groups = new Map(['#睡眠', '#行動', '#高次機能', 'Ito'].map(n => [n, nodes]));
	visible.reset(groups, 1, new Map(), parents);
	visible.update({ left: 0, top: 0, right: 3, bottom: 3 }, 2, 1, true);
	assert.deepEqual([...visible.counts], [['#睡眠', 2], ['Ito', 2]]);
});

test('cluster search keeps native colors and follows the target on screen', () => {
	const { highlightFile, withoutHighlight } = load(new URL('../src/graph/highlight.ts', import.meta.url));
	const { sonarPosition } = load(new URL('../src/graph/sonar.ts', import.meta.url));
	const original = { colorGroups: [{ query: '[year:2020]', color: { a: 1, rgb: 128 } }],
		search: 'path:"01_meta/"', showAttachments: false, showOrphans: false };
	const file = { path: '02_assets/A/A.pdf', extension: 'pdf' };
	const { highlight, options } = highlightFile(original, file, true);
	assert.equal(highlight.path, file.path);
	assert.equal(options.colorGroups, undefined);
	assert.equal(options.showAttachments, true);
	assert.ok(options.search.includes(' OR '));
	const current = { ...original, ...options };
	assert.deepEqual(current.colorGroups, original.colorGroups);
	assert.deepEqual(withoutHighlight(current, highlight), original);
	assert.equal(withoutHighlight({ ...current, search: 'edited' }, highlight).search, 'edited');
	const bounds = { top: 10, left: 5, bottom: 110, right: 105 };
	const target = { x: 55, y: 60, getSize: () => 10 };
	assert.deepEqual(sonarPosition(target, bounds, 200, 100, 0.5), { x: 100, y: 50, radius: 15 });
	assert.equal(sonarPosition(target, { ...bounds, left: 60 }, 200, 100, 0.5), undefined);
});

test('cluster palette draws a split outline without painting over a publication year', () => {
	const { paintNodes } = load(new URL('../src/graph/cluster-source.ts', import.meta.url));
	const strokes = [];
	const ctx = { canvas: { width: 100, height: 100 }, save() {}, restore() {}, setLineDash() {}, beginPath() {},
		arc(x, y, r) { assert.ok(r > 10); }, stroke() { strokes.push(this.strokeStyle); } };
	paintNodes(ctx, new Map([[{ x: 20, y: 20, getSize: () => 10 }, ['red', 'blue']]]),
		{ left: 0, right: 100, top: 0, bottom: 100 }, 1, true);
	assert.deepEqual(strokes, ['red', 'blue']);
});

test('work tabs keep a Crossref request and a draft alive across switches and stop on close', async () => {
	const element = () => ({ empty() {}, createDiv: element, createEl: element, setText() {} });
	api.ItemView = class { constructor(leaf) { this.leaf = leaf; this.contentEl = element(); } };
	const { WorkTabs } = load(new URL('../src/work-tabs.ts', import.meta.url));
	let create, unload, current;
	const workspace = {
		getLeaf(mode) {
			assert.equal(mode, 'tab');
			return { async setViewState(state) {
				assert.equal(state.pinned, true);
				current = this;
				this.view = create(this);
				await this.view.onOpen();
			}, detach() { this.view.onClose(); } };
		},
		revealLeaf(leaf) { current = leaf; },
	};
	const manager = new WorkTabs({ app: { workspace }, registerView(type, factory) { create = factory; }, register(fn) { unload = fn; } });
	const { app, note } = citationVault();
	const source = note('01_meta/A.md', { Doi: '10.1234/abc' });
	let answer, started, requests = 0;
	const requested = new Promise(resolve => { started = resolve; });
	api.requestUrl = () => new Promise(resolve => { answer = resolve; requests++; started(); });
	const { MetadataModal } = load(new URL('../src/metadata/modal.ts', import.meta.url));
	const form = new MetadataModal(app, source, () => true);
	let preview;
	form.preview = value => { preview = value; };
	await manager.open('paper', '書誌', () => form);
	const paper = current;
	await requested;
	const draft = { onOpen() { this.value = '編集中'; }, onClose() { this.closed = true; } };
	await manager.open('tags', 'タグ', () => draft);
	answer({ status: 200, json: { message: { DOI: '10.1234/abc', title: ['Paper'] } } });
	await new Promise(resolve => setTimeout(resolve, 0));
	assert.equal(preview.title, 'Paper');
	assert.equal(requests, 1);
	await manager.open('paper', '書誌', () => assert.fail('duplicate request'));
	assert.equal(current, paper);
	assert.equal(draft.value, '編集中');
	assert.equal(draft.closed, undefined);
	current.detach();
	assert.equal(form.closed, true);
	unload();
	assert.equal(draft.closed, true);
	delete api.requestUrl;
});

test('legacy migration keeps the memo, converts linked rows, and refuses files with a source', async () => {
	const { planRefMove, relocateRefs } = load(new URL('../src/references/relocate.ts', import.meta.url));
	const { app, files, note } = citationVault();
	const props = { Doi: '10.1234/b', status: '未所蔵', citation: 'Paper B' };
	const old = note('99_refs/(meta)B.md', props, '# Links\n- Source: [[]]\n- Translation: [[]]\n# Notes\nMy notes');
	old.name = '(meta)B.md';
	const other = { Doi: '10.1234/c', status: '未所蔵' };
	const owned = note('01_meta/(meta)C.md', other, '# Links\n- Source: [[02_assets/C/C.pdf]]');
	owned.name = '(meta)C.md';
	const a = note('01_meta/(meta)A.md', {}, '# References\n- ［1］ [[99_refs/(meta)B]] · Paper B <!-- papedian-ref 10.1234%2Fb linked -->');
	app.vault.createFolder = () => {};
	app.fileManager = { processFrontMatter: migrateFrontMatter, renameFile(file, path) {
		files.delete(file.path);
		file.path = path;
		file.name = path.split('/').pop();
		files.set(path, file);
	} };
	const result = await relocateRefs(app, [planRefMove(old, props), planRefMove(owned, other)], () => true);
	assert.equal(result.moved, 1);
	assert.equal(result.errors.length, 1);
	assert.equal(old.path, '99_refs/(ref)B.md');
	assert.ok(old.content.includes('papedian_key') && old.content.includes('My notes'));
	assert.ok(a.content.includes('[[99_refs/(ref)B]]') && a.content.includes('papedian-path') && a.content.includes('unresolved -->'));
	assert.equal(owned.path, '01_meta/(meta)C.md');
});

test('reading list stays available without overriding sidebar selection or the editor', async () => {
	api.ItemView = class {};
	api.View = class {};
	api.debounce = fn => Object.assign(fn, { cancel() {} });
	const { registerReadingList } = load(new URL('../src/reading-list.ts', import.meta.url));
	const editor = { getRoot: () => 'editor' };
	let selected = editor;
	let list, ready, changed;
	let created = 0, reveals = 0;
	const cleanup = [];
	const workspace = {
		onLayoutReady(fn) { ready = fn; },
		on(event, fn) { assert.equal(event, 'layout-change'); changed = fn; },
		getLeavesOfType(type) {
			assert.equal(type, 'papedian-reading-list');
			return list ? [list] : [];
		},
		getRightLeaf() {
			created++;
			return {
				async setViewState(state) {
					assert.equal(state.type, 'papedian-reading-list');
					changed();
					list = this;
					if (state.active) selected = this;
				},
				detach() { list = undefined; changed(); },
			};
		},
		getActiveViewOfType() { return { leaf: selected }; },
		async revealLeaf(leaf) { reveals++; selected = leaf; changed(); },
		setActiveLeaf(leaf, opts) { assert.equal(opts.focus, false); selected = leaf; },
	};
	const settings = { keepReadingListOpen: true };
	const plugin = {
		app: { workspace }, settings, registerView() {}, registerEvent() {},
		register(fn) { cleanup.push(fn); },
	};
	const tick = () => new Promise(resolve => setImmediate(resolve));
	let apply = registerReadingList(plugin);
	ready();
	changed();
	await tick();
	assert.equal(created, 1);
	assert.equal(selected, editor);
	changed();
	assert.equal(reveals, 1);
	list.detach();
	await tick();
	assert.equal(created, 2);
	assert.equal(selected, editor);
	cleanup.splice(0).forEach(fn => fn());
	apply = registerReadingList(plugin);
	ready();
	await tick();
	assert.equal(created, 2, 'reuse restored tab on startup');
	assert.equal(reveals, 3);
	settings.keepReadingListOpen = false;
	apply();
	assert.equal(list, undefined);
	changed();
	await tick();
	assert.equal(created, 2, 'disabled list stays closed');
	settings.keepReadingListOpen = true;
	apply();
	await tick();
	assert.equal(created, 3);
	cleanup.forEach(fn => fn());
	changed();
	assert.equal(created, 3, 'do not reopen after unload');
});

test('sonar is replaced for 30 seconds, keeps manual changes and never opens a graph on expiry', async t => {
	const { GraphSearch } = load(new URL('../src/graph/highlight.ts', import.meta.url));
	const original = { search: 'tag:#other', showOrphans: false, showAttachments: false, colorGroups: [] };
	const current = structuredClone(original);
	const view = { dataEngine: { getOptions: () => current, setOptions: changes => Object.assign(current, changes) }, onOptionsChange() {} };
	const timers = [];
	const cleared = [];
	let unload, reveals = 0;
	t.mock.method(globalThis.window, 'setTimeout', (fn, ms) => { timers.push({ fn, ms }); return timers.length; });
	t.mock.method(globalThis.window, 'clearTimeout', id => { cleared.push(id); });
	api.Notice = class {};
	const plugin = { settings: {}, register(fn) { unload = fn; }, app: { workspace: {
		getActiveViewOfType: () => null, getLeavesOfType: () => [{ view }], revealLeaf() { reveals++; },
	} } };
	const search = new GraphSearch(plugin);
	await search.show({ path: 'A.pdf', extension: 'pdf' });
	assert.equal(search.highlight.path, 'A.pdf');
	assert.equal(search.view, view);
	assert.equal(current.showAttachments, true);
	assert.deepEqual(current.colorGroups, []);
	assert.equal(plugin.settings.graphHighlight, undefined);
	plugin.settings.showClusters = true;
	await search.show({ path: 'B.md', extension: 'md' });
	assert.deepEqual(cleared, [1]);
	assert.deepEqual(timers.map(x => x.ms), [30000, 30000]);
	timers[0].fn();
	assert.equal(search.highlight.path, 'B.md');
	assert.equal(current.showAttachments, false);
	assert.ok(!current.search.includes('A'));
	current.search = 'edited';
	timers[1].fn();
	assert.equal(search.highlight, undefined);
	assert.deepEqual(current, { ...original, search: 'edited' });
	assert.equal(reveals, 2);
	await search.show({ path: 'A.pdf', extension: 'pdf' });
	unload();
	assert.deepEqual(cleared, [1, 2, 3]);
	assert.deepEqual(current, { ...original, search: 'edited' });
});

test('manual entry accepts title and DOI pairs, legacy numbered rows, and offline books', () => {
	const { pastedCitations } = load(new URL('../src/references/citation.ts', import.meta.url));
	assert.deepEqual(pastedCitations('A｜https://doi.org/10.1234/ABC\n2|B|10.1234/B\nC\n D\t10.1234/D'), [
		{ number: '1', text: 'A', doi: '10.1234/abc' },
		{ number: '2', text: 'B', doi: '10.1234/b' },
		{ number: '3', text: 'C', doi: undefined },
		{ number: '4', text: 'D', doi: '10.1234/d' },
	]);
	assert.throws(() => pastedCitations('A\nB｜bad'), /2 行目/);
	assert.throws(() => pastedCitations('｜10.1234/a'), /1 行目/);
});

test('manual references can be previewed, corrected and saved without a DOI on the source', async () => {
	const files = new Map();
	const source = new TFile('01_meta/(meta)A.md', '---\n{}\n---\n# Notes\nMy text');
	const owned = new TFile('01_meta/(meta)B.md', '---\n{"Doi":"10.1234/b"}\n---');
	for (const file of [source, owned]) files.set(file.path, file);
	const vault = {
		getMarkdownFiles: () => [...files.values()], getAbstractFileByPath: path => path === '99_refs' ? {} : files.get(path),
		read: file => file.content, cachedRead: file => file.content,
		process(file, fn) { file.content = fn(file.content); return file.content; },
		create(path, content) { const file = new TFile(path, content); files.set(path, file); return file; },
	};
	const buttons = new Map();
	let input;
	const old = { Setting: api.Setting, Notice: api.Notice };
	api.Notice = class {};
	api.Setting = class {
		setName() { return this; }
		setDesc() { return this; }
		addTextArea(cb) {
			cb({ inputEl: {}, setValue() { return this; }, setPlaceholder() { return this; }, onChange(fn) { input = fn; } });
			return this;
		}
		addButton(cb) {
			let label;
			cb({ setButtonText(s) { label = s; return this; }, setCta() { return this; }, setDisabled() { return this; },
				onClick(fn) { buttons.set(label, fn); } });
			return this;
		}
	};
	try {
		const modal = new ReferenceModal({ vault }, source);
		modal.titleEl = { setText() {} };
		modal.contentEl = { empty() { buttons.clear(); }, createEl() { return this; }, setText() {} };
		await modal.onOpen();
		input('Typo｜10.1234/x');
		buttons.get('候補に追加')();
		buttons.get('候補から外す')();
		input('Owned｜10.1234/B\nNew paper｜10.1234/c\nSame paper|10.1234/C');
		buttons.get('候補に追加')();
		assert.equal(files.size, 2);
		await buttons.get('2 件を反映')();
		assert.ok(source.content.includes('[[01_meta/(meta)B]]'));
		assert.ok(source.content.includes('[[99_refs/(ref)New paper|New paper]]'));
		assert.equal(files.size, 3);
		assert.match(files.get('99_refs/(ref)New paper.md').content, /10\.1234\/c/);
		assert.ok(source.content.includes('My text'));
	} finally { Object.assign(api, old); }
});

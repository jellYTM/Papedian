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
		const modal = new ReferenceModal(app, note, () => false);
		modal.merge(id === 'A' ? refs : [{ ...refs[0], title: 'Alternate spelling' }, refs[1]]);
		await modal.save();
		assert.match(note.content, /\[\[99_refs\/\(ref\)Target\|(?:Target|Alternate spelling)\]\]/);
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
	const modal = new ReferenceModal(app, source, () => false);
	modal.merge(refs.slice(0, 1));
	await modal.save();
	assert.equal([...notes.keys()].filter(path => path.startsWith('01_meta/')).length, 3);
	modal.merge(pastedCitations('3｜An explicit stub｜10.1234/stub'));
	modal.targets.set('10.1234/stub', 'create');
	await modal.save();
	assert.ok(notes.has('99_refs/(meta)An explicit stub.md'));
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
	assert.ok(groups[0].query.includes('[author:/^A\\.B$/] [author:/^C$/] -[author:/^Z$/]'));
	assert.ok(groups[1].query.includes('-[author:/^C$/]'));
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
		['02_assets/A/(translate)A.md', 'read'],
	];
	const app = {
		vault: { getMarkdownFiles: () => notes.map(([path, status]) => ({ path, status, extension: 'md' })) },
		metadataCache: { getFileCache: file => ({ frontmatter: file.status === undefined ? {} : { status: file.status } }) },
	};
	assert.deepEqual(paperKinds(app), { read: 2, owned: 3, unowned: 2 });
	const groups = statusGroups({ read: 0x00ff00, owned: 0x0000ff });
	assert.deepEqual(groups.map(g => g.query), ['path:"01_meta/" [status:/^read(?!ing)/]', 'path:"01_meta/"']);
	assert.deepEqual(groups.map(g => g.color.rgb), [0x00ff00, 0x0000ff]);
	assert.deepEqual(statusGroups({ unowned: 1 }).map(g => g.query), ['path:"99_refs/"']);
});

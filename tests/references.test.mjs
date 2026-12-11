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

test('bulk relocation preserves holdings and notes that changed after preview or collided', async () => {
	const { planRefMove, relocateRefs } = load(new URL('../src/references/relocate.ts', import.meta.url));
	const files = new Map();
	const add = (path, props) => {
		const file = new TFile(path, '---\n' + JSON.stringify(props) + '\n---\n# Notes\nMy notes');
		file.name = path.split('/').at(-1);
		files.set(path, file);
		return file;
	};
	const moves = ['A', 'B', 'C'].map(id => planRefMove(add('01_meta/(meta)' + id + '.md', { status: '未所蔵' }), { status: '未所蔵' }));
	add('99_refs/(meta)B.md', { title: 'Other paper' });
	moves[2].file.content = moves[2].file.content.replace('未所蔵', 'unread');
	const app = { vault: { getAbstractFileByPath: p => p === '99_refs' ? {} : files.get(p),
		read: file => file.content, getMarkdownFiles: () => [...files.values()] },
		fileManager: { renameFile: (file, path) => { files.delete(file.path); file.path = path; files.set(path, file); } } };
	const run = () => relocateRefs(app, moves, () => true);
	const result = await run();
	assert.equal(result.moved, 1);
	assert.equal(result.errors.length, 1);
	assert.ok(files.get('99_refs/(meta)A.md').content.endsWith('My notes'));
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
		fileManager: { renameFile: (f, path) => { f.path = path; } } };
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
		assert.equal(file.path, '99_refs/(meta)Book.md');
		assert.ok(file.content.endsWith('# Notes\nKeep'));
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

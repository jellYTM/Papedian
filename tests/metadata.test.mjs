import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compileFunction } from 'node:vm';
import ts from 'typescript';

globalThis.window ??= globalThis;

// Exercise the actual metadata workflow, replacing only the Obsidian runtime and HTTP transport.
function loadMetadata(obsidian) {
	const modules = new Map();
	function load(name) {
		if (modules.has(name)) return modules.get(name);
		const source = readFileSync(new URL('../src/metadata/' + name + '.ts', import.meta.url), 'utf8');
		const { outputText } = ts.transpileModule(source, {
			compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
		});
		const exports = {};
		modules.set(name, exports);
		compileFunction(outputText, ['exports', 'require'])(exports,
			id => id === 'obsidian' ? obsidian : load(id.startsWith('../') ? id : id.slice(2)));
		return exports;
	}
	return load;
}

const doi = '10.1234/paper(2)';
const work = { DOI: doi, title: ['Paper title'], author: [{ given: 'Jane', family: 'Doe' }, { name: 'Study Group' }],
	published: { 'date-parts': [[2022, 3, 1]] }, 'container-title': ['Journal'] };

class TFile {}
class TFolder {}
const note = Object.assign(new TFile(), { path: '01_meta/(meta)A.md', basename: '(meta)A', extension: 'md' });
const pdf = Object.assign(new TFile(), { basename: 'A', extension: 'PDF' });

function fixture(properties, candidates = [doi]) {
	const requests = [];
	const pages = [];
	const notice = [];
	const buttons = new Map();
	const inputs = [];
	let destroyed = 0;
	const element = () => ({ empty() {}, setText() {}, createEl() { return element(); } });
	const obsidian = {
		TFile, TFolder,
		requireApiVersion: () => true,
		getFrontMatterInfo: () => ({ frontmatter: 'fixture' }),
		parseYaml: () => ({ ...properties }),
		requestUrl: async params => {
			requests.push(params);
			return { status: 200, json: { message: work } };
		},
		loadPdfJs: async () => ({
			getDocument: () => ({
				promise: Promise.resolve({
					getMetadata: async () => ({ metadata: { get: key => key === 'prism:doi' ? candidates[0] : null } }),
					getPage: async number => {
						pages.push(number);
						return { getTextContent: async () => ({ items: [
							...candidates.map(str => ({ str, hasEOL: true })),
							{ str: 'References', hasEOL: true }, { str: '10.1234/not-the-paper' },
						] }) };
					},
				}),
				destroy: async () => { destroyed++; },
			}),
		}),
		Modal: class {
			constructor(app) { this.app = app; this.titleEl = element(); this.contentEl = element(); }
			close() { this.onClose(); }
		},
		Notice: class { constructor(value) { notice.push(value); } },
		Setting: class {
			setName() { return this; }
			setDesc() { return this; }
			addTextArea(cb) { return this.addText(cb); }
			addText(cb) {
				cb({ inputEl: {}, setValue() { return this; }, onChange(fn) { inputs.push(fn); return this; } });
				return this;
			}
			addButton(cb) {
				let label;
				cb({ buttonEl: {}, setButtonText(text) { label = text; return this; }, setCta() { return this; },
					onClick(fn) { buttons.set(label, fn); return this; } });
				return this;
			}
		},
	};
	const app = {
		vault: {
			read: async () => '# Links\n- Source: [[]]\n# Notes\nMy notes',
			getFiles: () => [],
			readBinary: async file => { assert.equal(file, pdf); return new ArrayBuffer(1); },
			getAbstractFileByPath(path) {
				if (path === note.path) return note;
				if (path === '02_assets/A') return Object.assign(new TFolder(), { children: [pdf] });
				return null;
			},
		},
		metadataCache: { getFileCache: () => ({}) },
		fileManager: { processFrontMatter: async (target, fn) => { assert.equal(target, note); fn(properties); } },
	};
	const load = loadMetadata(obsidian);
	const modal = new (load('modal').MetadataModal)(app, note, () => true);
	modal.titleEl = element();
	modal.contentEl = element();
	return { app, obsidian, load, modal, requests, pages, buttons, inputs, notice, destroyed: () => destroyed };
}

test('saved DOI uses Crossref only, previews first, fills only still-empty properties', async () => {
	const props = { Doi: 'https://doi.org/10.1234/PAPER(2)', title: '', year: null, author: [], status: 'read', tags: ['x'] };
	const { modal, requests, pages, buttons, notice } = fixture(props);
	await modal.onOpen();
	assert.deepEqual(pages, []);
	assert.deepEqual(requests, [{ url: 'https://api.crossref.org/works/' + doi, headers: { Accept: 'application/json' }, throw: false }]);
	assert.equal(props.title, '');
	props.title = 'User edit during lookup';
	await buttons.get('書誌情報を反映')();
	assert.deepEqual(props, { Doi: 'https://doi.org/10.1234/PAPER(2)', title: 'User edit during lookup',
		year: 2022, author: ['Jane Doe', 'Study Group'], journal: 'Journal', status: 'read', tags: ['x'] });
	assert.equal(notice.length, 1);
});

test('PDF discovery deduplicates embedded and first-page DOIs and ignores the bibliography', async () => {
	const props = { Doi: '' };
	const { modal, pages, requests, destroyed, buttons } = fixture(props);
	await modal.onOpen();
	assert.deepEqual(pages, [1]);
	assert.equal(destroyed(), 1);
	assert.equal(requests.length, 1);
	await buttons.get('書誌情報を反映')();
	assert.equal(props.Doi, doi);
});

for (const candidates of [[], [doi, '10.9999/another']]) {
	test('waits for input with ' + candidates.length + ' PDF DOI candidates', async () => {
		const { modal, requests, buttons } = fixture({}, candidates);
		await modal.onOpen();
		assert.equal(requests.length, 0);
		assert.equal(buttons.has('Crossref に照会'), true);
		assert.equal(buttons.has('照会'), candidates.length > 1);
	});
}

test('preserves a DOI changed or cleared after lookup, and skips a no-op rewrite', async () => {
	const props = { doi: '10.1000/other' };
	const { load, app } = fixture(props);
	const { applyWork } = load('note');
	await assert.rejects(applyWork(app, note, doi, { Doi: doi, year: 2022 }), /変更/);
	props.doi = '';
	await assert.rejects(applyWork(app, note, doi, { Doi: doi, year: 2022 }), /変更/);
	props.doi = doi;
	const n = await applyWork(app, note, doi, { Doi: doi });
	assert.equal(n, 0);
	assert.deepEqual(props, { doi });
});

test('can enter a DOI and save metadata even if the PDF cannot be opened', async () => {
	const props = { DOI: null };
	const { modal, obsidian, buttons, inputs, requests } = fixture(props);
	obsidian.loadPdfJs = async () => { throw new Error('unreadable PDF'); };
	await modal.onOpen();
	assert.equal(requests.length, 0);
	inputs.at(-1)('https://doi.org/' + doi);
	await buttons.get('Crossref に照会')();
	await buttons.get('書誌情報を反映')();
	assert.equal(props.DOI, doi);
	assert.equal(props.title, work.title[0]);
	assert.ok(!('Doi' in props));
});

test('prefer the Source link over a PDF inferred from the meta note name', () => {
	const { app, load, obsidian } = fixture({});
	const explicit = Object.assign(new TFile(), { extension: 'pdf' });
	app.metadataCache.getFileCache = () => ({ links: [{ position: { start: { line: 1 } }, original: '[[stale.pdf]]', link: 'stale.pdf' }] });
	obsidian.parseLinktext = path => ({ path });
	app.metadataCache.getFirstLinkpathDest = (path, owner) => {
		assert.equal(path, 'another.pdf');
		assert.equal(owner, note.path);
		return explicit;
	};
	assert.equal(load('pdf').sourcePdf(app, note, '# Links\n- Source: [[another.pdf]]'), explicit);
	app.vault.getFiles = () => [{ name: 'another.pdf' }, { name: 'Another.pdf' }];
	assert.equal(load('pdf').sourcePdf(app, note, '# Links\n- Source: [[another.pdf]]'), undefined);
});

test('disabled lookup, missing record and conflicting metadata never write a note', async () => {
	const { obsidian, load, app, requests } = fixture({ Doi: doi });
	const modal = new (load('modal').MetadataModal)(app, note, () => false);
	modal.contentEl = modal.titleEl = { setText() {} };
	await modal.onOpen();
	assert.equal(requests.length, 0);
	const { lookupWork, parseWork } = load('crossref');
	obsidian.requestUrl = async () => ({ status: 404 });
	await assert.rejects(lookupWork(doi), /見つかりません/);
	assert.throws(() => parseWork({ message: work }, '10.1234/other'), /一致/);
	const partial = parseWork({ message: { DOI: doi, issued: { 'date-parts': [[2007]] } } }, doi);
	assert.deepEqual(load('note').missingProperties({}, partial), { Doi: doi, year: 2007 });
});

test('DOI extraction preserves SICI syntax and balanced parentheses', () => {
	const { load } = fixture({});
	const { normalizeDoi, findDois } = load('doi');
	assert.equal(normalizeDoi('DOI: 10.1234/X'), '10.1234/x');
	assert.equal(normalizeDoi('https://example.com/10.1234/x'), undefined);
	assert.deepEqual(findDois('(10.1234/Paper(2)).'), [doi]);
	assert.deepEqual(findDois('https://doi.org/10.1234/Paper(2)?tracking=example'), [doi]);
	assert.deepEqual(findDois('10.1234/(SICI)AB<C>2.0.CO;2-W'), ['10.1234/(sici)ab<c>2.0.co;2-w']);
});

test('review corrects stored fields, authors and year, and can omit a suggested journal', async () => {
	const props = { Doi: doi, Title: 'Old title' };
	const { modal, buttons, inputs } = fixture(props);
	await modal.onOpen();
	inputs[0]('Correct title');
	inputs[1]('A, B\nTeam');
	inputs[2]('invalid');
	inputs[3]('');
	await buttons.get('書誌情報を反映')();
	assert.deepEqual(props, { Doi: doi, Title: 'Old title' });
	inputs[2]('1999');
	await buttons.get('書誌情報を反映')();
	assert.deepEqual(props, { Doi: doi, Title: 'Correct title', author: ['A, B', 'Team'], year: 1999 });
});

test('a concurrent edit to a corrected field prevents a partial metadata write', async () => {
	const props = { Doi: doi, title: 'Old title' };
	const { modal, buttons, inputs } = fixture(props);
	await modal.onOpen();
	inputs[0]('My correction');
	props.title = 'Concurrent title';
	await buttons.get('書誌情報を反映')();
	assert.deepEqual(props, { Doi: doi, title: 'Concurrent title' });
});

test('automatic holding matching requires a DOI in a document identifier field', async () => {
	const { app, load, obsidian } = fixture({});
	const { pdfDois } = load('pdf');
	let identifier;
	obsidian.loadPdfJs = async () => ({ getDocument: () => ({
		promise: Promise.resolve({
			getMetadata: async () => ({ metadata: { get: key => key === 'prism:doi' ? identifier : null }, info: { Subject: 'Ref ' + doi } }),
			getPage: async () => ({ getTextContent: async () => ({ items: [{ str: doi }] }) }),
		}),
		destroy() {},
	}) });
	assert.deepEqual(await pdfDois(app, pdf), [doi]);
	assert.deepEqual(await pdfDois(app, pdf, true), []);
	identifier = 'https://doi.org/' + doi;
	assert.deepEqual(await pdfDois(app, pdf, true), [doi]);
});

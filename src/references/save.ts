import { App, Notice, requireApiVersion, stringifyYaml, TFile } from 'obsidian';
import { isMetaNote, readNoteProperties, storedDoi, REF_DIRECTORY } from '../metadata/note';
import { Citation, citationKey } from './citation';
import { addReferenceLines, hasReferences, ReferenceLine } from './section';
import { ReferenceLibrary, ensureRefDirectory, stopNotice } from './library';
import { mapRefRows, moveRefLink, refKey, rekeyRefLine } from './ref-paths';
import { storageStem } from '../paper-files';

export async function saveReferences(app: App, note: TFile, doi: string | undefined, refs: Iterable<Citation>,
	targets?: Map<string, TFile | 'create'>, batch?: { library: ReferenceLibrary; active: () => boolean }, online = () => false) {
	const { vault, fileManager } = app;
	if (!requireApiVersion('1.5.7')) throw new Error('Obsidian の更新が必要です。');
	const check = (content: string) => {
		if (!isMetaNote(note) || vault.getAbstractFileByPath(note.path) !== note ||
			storedDoi(readNoteProperties(content)) !== doi) throw new Error('引用元を確認して開き直してください。');
	};
	const original = await vault.read(note);
	check(original);
	if (batch && (!batch.active() || hasReferences(original))) return false;
	const known = new Map<string, TFile[]>();
	for (const file of vault.getMarkdownFiles().filter(isMetaNote)) {
		let props: Record<string, unknown>;
		let doi: string | undefined;
		try {
			props = app.metadataCache.getFileCache(file)?.frontmatter ?? readNoteProperties(await vault.cachedRead(file));
			doi = storedDoi(props);
		} catch { continue; }
		const key = doi ?? (typeof props.citation === 'string' ? citationKey({ number: '', text: props.citation }) : undefined);
		if (key) known.set(key, [...(known.get(key) ?? []), file]);
	}
	const rows: ReferenceLine[] = [];
	const physical = new Map<string, string>();
	const library = batch?.library ?? new ReferenceLibrary(app, online);
	if (!batch) await library.load();
	const failures = library.failures;
	const stopped = library.stopped;
	for (const ref of refs) {
		if (ref.doi && ref.doi === doi) continue;
		let link: string | undefined;
		const key = citationKey(ref);
		const choice = targets?.get(key);
		if (choice instanceof TFile) {
			if (vault.getAbstractFileByPath(choice.path) !== choice) throw new Error('選択したノートを確認してください。');
			link = fileManager.generateMarkdownLink(choice, note.path);
		} else if (choice === 'create' || known.has(key)) {
			const matches = known.get(key) ?? [];
			let file = matches[0];
			if (!file) {
				const safe = storageStem(ref.title || ref.text || ref.doi || '', vault.adapter);
				await ensureRefDirectory(app);
				const base = REF_DIRECTORY + '/(meta)' + safe;
				let path = base + '.md';
				let n = 2;
				while (vault.getAbstractFileByPath(path)) path = base + ' (' + n++ + ').md';
				const yaml = stringifyYaml({ title: ref.title || '', ...(ref.author && { author: [ref.author] }), ...(ref.year && { year: ref.year }), Doi: ref.doi || '', status: '未所蔵', citation: ref.text });
				file = await vault.create(path, '---\n' + yaml.trimEnd() + '\n---\n\n# Links\n- Source: [[]]\n- Translation: [[]]\n\n# Notes\n');
				known.set(key, [file]);
			}
			if (matches.length <= 1) link = fileManager.generateMarkdownLink(file, note.path);
		}
		if (batch && !batch.active()) return false;
		if (link) rows.push({ ref, link });
		else {
			const file = await library.get(ref);
			physical.set(key, file.path.slice(0, -3));
			const label = (ref.title || ref.text).replace(/[[\]|<>\r\n]/g, ' ').trim();
			rows.push({ ref, link: '[[' + file.path.slice(0, -3) + (label ? '|' + label : '') + ']]', unresolved: true });
		}
	}
	let changed = false;
	if (requireApiVersion('1.5.7')) await vault.process(note, content => {
		check(content);
		if (batch && (!batch.active() || hasReferences(content))) return content;
		// Bring older rows to the current key first so that re-imported
		// citations are recognised instead of being added a second time.
		const migrated = mapRefRows(content, (line, old) => {
			const path = physical.get(refKey(old.key));
			const moved = !path || !old.path.startsWith('01_meta/') || vault.getAbstractFileByPath(old.path + '.md')
				? line : moveRefLink(line, old, path);
			return rekeyRefLine(moved, old);
		});
		const next = addReferenceLines(migrated, rows);
		changed = next !== content;
		return next;
	});
	if (library.stopped && !stopped) new Notice(stopNotice(library.stopped), 0);
	else if (library.failures > failures) new Notice(`引用先 DOI の照会に ${library.failures - failures} 件失敗しました。引用情報を使って保存しました。`);
	return changed;
}

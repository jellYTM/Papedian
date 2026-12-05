import { App, requireApiVersion, stringifyYaml, TFile } from 'obsidian';
import { isMetaNote, readNoteProperties, storedDoi } from '../metadata/note';
import { Citation, citationKey } from './citation';
import { addReferenceLines, hasReferences, ReferenceLine } from './section';
import { ReferencePaths } from './ref-paths';
import { storageStem } from '../paper-files';

export async function saveReferences(app: App, note: TFile, doi: string | undefined, refs: Iterable<Citation>,
	targets?: Map<string, TFile | 'create'>, batch?: { paths: ReferencePaths; active: () => boolean }) {
	const { vault, fileManager } = app;
	if (!requireApiVersion('1.5.7')) throw new Error('Obsidian の更新が必要です。');
	const check = (content: string) => {
		if (!isMetaNote(note) || vault.getAbstractFileByPath(note.path) !== note ||
			storedDoi(readNoteProperties(content)) !== doi) throw new Error('引用元を確認して開き直してください。');
	};
	check(await vault.read(note));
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
	const paths = batch?.paths ?? new ReferencePaths(app);
	if (!batch) await paths.load();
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
				const base = '01_meta/(meta)' + safe;
				let path = base + '.md';
				let n = 2;
				while (vault.getAbstractFileByPath(path)) path = base + ' (' + n++ + ').md';
				const yaml = stringifyYaml({ title: ref.title || '', ...(ref.author && { author: [ref.author] }), ...(ref.year && { year: ref.year }), Doi: ref.doi || '', status: '未所蔵', citation: ref.text });
				file = await vault.create(path, '---\n' + yaml.trimEnd() + '\n---\n\n# Links\n- Source: [[]]\n- Translation: [[]]\n\n# Notes\n');
				known.set(key, [file]);
			}
			if (matches.length <= 1) link = fileManager.generateMarkdownLink(file, note.path);
		}
		rows.push(link ? { ref, link } : { ref, link: paths.link(ref), unresolved: true });
	}
	let changed = false;
	if (requireApiVersion('1.5.7')) await vault.process(note, content => {
		check(content);
		if (batch && (!batch.active() || hasReferences(content))) return content;
		const next = addReferenceLines(content, rows);
		changed = next !== content;
		return next;
	});
	return changed;
}

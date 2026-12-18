import { processCitations } from './cleanup';
import { App, Notice, requireApiVersion, stringifyYaml, TFile } from 'obsidian';
import { isMetaNote, readNoteProperties, storedDoi, REF_DIRECTORY } from '../metadata/note';
import { Citation, citationKey } from './citation';
import { addReferenceLines, hasReferences, ReferenceLine } from './section';
import { ReferenceLibrary, stopNotice } from './library';
import { mapReferenceSection, mapRefRows, moveRefLink, refKey, rekeyRefLine } from './ref-paths';
import { fileVersion, metaKeys, metaTargets, referenceLink } from './targets';
import { createReference } from './create';
import { storageStem } from '../paper-files';

export async function saveReferences(app: App, note: TFile, doi: string | undefined, refs: Iterable<Citation>,
	targets?: Map<string, TFile | 'create'>, batch?: { library: ReferenceLibrary; active: () => boolean }, online = () => false) {
	const { vault } = app;
	if (!requireApiVersion('1.5.7')) throw new Error('Obsidian の更新が必要です。');
	const check = (content: string) => {
		if (!isMetaNote(note) || vault.getAbstractFileByPath(note.path) !== note ||
			storedDoi(readNoteProperties(content)) !== doi) throw new Error('引用元を確認して開き直してください。');
	};
	const original = await vault.read(note);
	check(original);
	if (batch && (!batch.active() || hasReferences(original))) return false;
	const confirmed = new Set<string>();
	mapReferenceSection(original, line => {
		const existing = line.match(/<!-- papedian-ref (\S+) linked -->$/);
		if (existing?.[1]) confirmed.add(existing[1]);
		const marker = line.match(/<!-- papedian-match (\S+) --> <!-- papedian-ref (\S+) (?:linked|unresolved) -->$/);
		if (marker?.[1] && marker[2]) {
			confirmed.add(marker[1]);
			confirmed.add(marker[2]);
		}
		return line;
	});
	const known = await metaTargets(app);
	const selected: { file: TFile; check: (props: Record<string, unknown>) => boolean; unchanged: () => boolean }[] = [];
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
		if (confirmed.has(encodeURIComponent(key))) continue;
		const choice = targets?.get(key);
		if (choice instanceof TFile) {
			if (choice === note || !isMetaNote(choice)) throw new Error('選択したノートを確認してください。');
			const compatible = (props: Record<string, unknown>) => {
				const actual = storedDoi(props);
				return !ref.doi || !actual || actual === ref.doi;
			};
			if (!compatible(readNoteProperties(await vault.read(choice)))) throw new Error('選択したノートの DOI が引用と異なります：' + choice.path);
			selected.push({ file: choice, check: compatible, unchanged: fileVersion(app, choice) });
			link = referenceLink(choice, note);
		} else if (choice === 'create' || known.has(key)) {
			const matches = known.get(key) ?? [];
			let file = matches[0];
			if (!file) {
				const safe = storageStem(ref.title || ref.text || ref.doi || '', vault.adapter);
				const base = REF_DIRECTORY + '/(meta)' + safe;
				const yaml = stringifyYaml({ title: ref.title || '', ...(ref.author && { author: [ref.author] }), ...(ref.year && { year: ref.year }), Doi: ref.doi || '', status: '未所蔵', citation: ref.text });
				file = await createReference(app, base, key, '---\n' + yaml.trimEnd() + '\n---\n\n# Links\n- Source: [[]]\n- Translation: [[]]\n\n# Notes\n');
				known.set(key, [file]);
			}
			if (matches.length <= 1 && file !== note) {
				selected.push({ file, check: props => metaKeys(props).includes(key), unchanged: fileVersion(app, file) });
				link = referenceLink(file, note);
			}
		}
		if (batch && !batch.active()) return false;
		if (link) rows.push({ ref, link });
		else {
			const file = await library.get(ref);
			selected.push({ file, check: props => typeof props.papedian_key === 'string' && refKey(props.papedian_key) === key &&
				(!ref.doi || storedDoi(props) === ref.doi), unchanged: fileVersion(app, file) });
			physical.set(key, file.path.slice(0, -3));
			const label = (ref.title || ref.text).replace(/[[\]|<>\r\n]/g, ' ').trim();
			rows.push({ ref, link: '[[' + file.path.slice(0, -3) + (label ? '|' + label : '') + ']]', unresolved: true });
		}
	}
	for (const target of selected) {
		const { file } = target;
		const props = readNoteProperties(await vault.read(file));
		if (!target.unchanged() || !target.check(props)) {
			throw new Error('引用先が変更されました。確認して再試行してください：' + file.path);
		}
	}
	let changed = false;
	await processCitations(app, note, content => {
		check(content);
		if (selected.some(target => !target.unchanged())) throw new Error('引用先が変更されました。再試行してください。');
		if (batch && (!batch.active() || hasReferences(content))) return content;
		// Bring older rows to the current key first so that re-imported
		// citations are recognised instead of being added a second time.
		const migrated = mapRefRows(content, (line, old) => {
			const path = physical.get(refKey(old.key));
			const moved = !path || path === old.path || vault.getAbstractFileByPath(old.path + '.md')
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

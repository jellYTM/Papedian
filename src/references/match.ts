import { App, requireApiVersion, TFile } from 'obsidian';
import { isMetaNote, REF_DIRECTORY } from '../metadata/note';
import { mapRefRows, moveRefLink, referenceWrites, RefRow } from './ref-paths';
import { comparePapers, paperInfo, PaperInfo } from './similarity';
import { fileVersion, referenceLink } from './targets';
import { processCitations, queueConfirmedRef } from './cleanup';

interface Occurrence { source: TFile; line: string }
export interface MatchGroup {
	ref: PaperInfo;
	rows: Occurrence[];
	options: NonNullable<ReturnType<typeof comparePapers>>[];
}

export async function findMatches(app: App, active = () => true) {
	if (!requireApiVersion('1.5.7')) throw new Error('Obsidian の更新が必要です。');
	const papers: PaperInfo[] = [];
	const cited = new Map<string, Occurrence[]>();
	const sourceDois = new Map<TFile, string>();
	for (const file of app.vault.getMarkdownFiles()) {
		if (!active()) return [];
		if (!file.path.startsWith(REF_DIRECTORY + '/(ref)') && !isMetaNote(file)) continue;
		const content = await app.vault.cachedRead(file);
		let paper: PaperInfo | undefined;
		try { paper = paperInfo(file, content); } catch { continue; }
		if (!paper) continue;
		papers.push(paper);
		if (!paper.meta) continue;
		if (paper.doi) sourceDois.set(file, paper.doi);
		mapRefRows(content, (line, row) => {
			if (!row.key.startsWith('text:') || line.includes('<!-- papedian-match ')) return line;
			const path = row.path + '.md';
			const rows = cited.get(path) ?? [];
			rows.push({ source: file, line });
			cited.set(path, rows);
			return line;
		});
	}
	const groups: MatchGroup[] = [];
	let checked = 0;
	for (const ref of papers) {
		if (ref.meta || ref.doi || !ref.key) continue;
		const marker = '<!-- papedian-ref ' + encodeURIComponent(ref.key) + ' unresolved -->';
		const rows = cited.get(ref.file.path)?.filter(row => row.line.endsWith(marker));
		if (!rows?.length) continue;
		const options: MatchGroup['options'] = [];
		for (const candidate of papers) {
			if (++checked % 3000 === 0) await new Promise(resolve => window.setTimeout(resolve, 0));
			if (!active()) return [];
			if (rows.some(row => row.source === candidate.file ||
				(candidate.doi && sourceDois.get(row.source) === candidate.doi))) continue;
			const match = comparePapers(ref, candidate);
			if (match) options.push(match);
		}
		options.sort((a,b) => b.score - a.score || Number(b.candidate.meta) - Number(a.candidate.meta) ||
			a.candidate.file.path.localeCompare(b.candidate.file.path));
		groups.push({ ref, rows, options });
	}
	return groups.sort((a,b) => (b.options[0]?.score ?? 0) - (a.options[0]?.score ?? 0));
}

function matchedLine(line: string, row: RefRow, source: TFile, target: PaperInfo) {
	const key = target.doi ?? target.key ?? row.key;
	const state = target.meta ? 'linked' : 'unresolved';
	const next = target.meta
		? line.replace(row.link, () => referenceLink(target.file, source, row.label)).replace(/<!-- papedian-path \S+ --> /, '')
		: moveRefLink(line, row, target.file.path.slice(0, -3));
	const marker = '<!-- papedian-match ' + encodeURIComponent(row.key) + ' --> ' +
		'<!-- papedian-ref ' + encodeURIComponent(key) + ' ' + state + ' -->';
	const updated = next.replace(/<!-- papedian-ref \S+ unresolved -->$/, () => marker);
	if (!target.doi) return updated;
	const url = encodeURIComponent(target.doi).replace('%2F', '/');
	return updated.replace(/<!-- papedian-(?:path|bib|match) /, part => '· [DOI](<https://doi.org/' + url + '>) ' + part);
}

export async function applyMatch(app: App, group: MatchGroup, target: PaperInfo, rows: Occurrence[], active = () => true) {
	if (referenceWrites.has(app)) throw new Error('別の参考文献を更新中です。');
	if (!group.options.some(option => option.candidate === target)) throw new Error('候補を選び直してください。');
	referenceWrites.add(app);
	let count = 0;
	try {
		const unchanged = [group.ref, target].map(paper => fileVersion(app, paper.file));
		for (const paper of [group.ref, target]) {
			if (paperInfo(paper.file, await app.vault.read(paper.file))?.signature !== paper.signature) {
				throw new Error('書誌情報が変更されました。再検索してください。');
			}
		}
		const sources = new Map<TFile, Set<string>>();
		for (const row of rows) {
			if (!group.rows.includes(row)) continue;
			const lines = sources.get(row.source) ?? new Set<string>();
			lines.add(row.line);
			sources.set(row.source, lines);
		}
		for (const [source, lines] of sources) {
			if (!active()) break;
			if (!isMetaNote(source) || app.vault.getAbstractFileByPath(source.path) !== source || source === target.file) continue;
			const before = count;
			await processCitations(app, source, content => {
				if (target.doi && paperInfo(source, content)?.doi === target.doi) return content;
				return mapRefRows(content, (line, row) => {
					if (!active() || !lines.has(line) || !unchanged.every(check => check()) ||
						row.key !== group.ref.key || row.path + '.md' !== group.ref.file.path) return line;
					count++;
					return matchedLine(line, row, source, target);
				});
			});
			if (target.meta && count > before && group.ref.key) {
				queueConfirmedRef(app, group.ref.file, group.ref.key, target.file);
			}
		}
		return count;
	} finally { referenceWrites.delete(app); }
}

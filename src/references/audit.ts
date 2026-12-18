import { processCitations } from './cleanup';
import { App, requireApiVersion, TFile } from 'obsidian';
import { normalizeDoi } from '../metadata/doi';
import { isMetaNote, readNoteProperties, REF_DIRECTORY, storedDoi } from '../metadata/note';
import { citationKey } from './citation';
import { conflictingDoi, markdownRefLink, mapReferenceSection, refKey, referenceWrites } from './ref-paths';
import { fileVersion, metaTargets, referenceLink } from './targets';

interface Finding {
	source: TFile;
	line: string;
	doi: string;
	from: string;
	to?: string;
	reason?: string;
	replacement?: string;
	unchanged?: () => boolean;
}

export async function inspectCitationLinks(app: App) {
	if (!requireApiVersion('1.5.7')) throw new Error('Obsidian の更新が必要です。');
	const files = app.vault.getMarkdownFiles();
	const versions = new Map(files.filter(file => file.path.startsWith(REF_DIRECTORY + '/(ref)') || isMetaNote(file))
		.map(file => [file, fileVersion(app, file)] as const));
	const metas = await metaTargets(app);
	const refs = new Map<string, TFile[]>();
	const findings: Finding[] = [];
	for (const file of files.filter(f => f.path.startsWith(REF_DIRECTORY + '/(ref)'))) {
		const content = await app.vault.read(file);
		try {
			const props = readNoteProperties(content);
			const doi = storedDoi(props) ?? (typeof props.citation === 'string' && props.citation.trim()
				? citationKey({ number: '', text: props.citation }) : undefined);
			if (!doi || typeof props.papedian_key !== 'string' || refKey(props.papedian_key) !== doi) continue;
			const group = refs.get(doi) ?? [];
			group.push(file);
			refs.set(doi, group);
		} catch { /* An invalid record cannot verify a citation. */ }
	}
	for (const source of files.filter(isMetaNote)) {
		const index = app.metadataCache.resolvedLinks;
		const resolved = index && app.metadataCache.getFileCache(source) ? index[source.path] ?? {} : undefined;
		mapReferenceSection(await app.vault.read(source), line => {
			const marker = line.match(/<!-- papedian-ref (\S+) (linked|unresolved) -->$/);
			const link = line.match(/^- ［[^\r\n]*?］ (\[\[([^|\]\r\n]+)(?:\|([^\]\r\n]*))?\]\]|\[((?:\\.|[^\]\\])*)\]\((?:<[^>]*>|.+?)\)) · /);
			if (!marker?.[1] || !link?.[1]) return line;
			let doi: string | undefined;
			try {
				const key = decodeURIComponent(marker[1]);
				doi = key.startsWith('text:') && marker[2] === 'unresolved' ? key : normalizeDoi(key);
			} catch { return line; }
			if (!doi) return line;
			const issue: Finding = { source, line, doi, from: link[1] };
			const owned = doi.startsWith('text:') ? undefined : metas.get(doi);
			const targets = owned ?? refs.get(doi) ?? [];
			const target = targets[0];
			if (conflictingDoi(line, doi)) issue.reason = '表示 DOI と引用行の識別子が異なります';
			else if (!target) issue.reason = '一致するノートがありません';
			else if (targets.length !== 1) issue.reason = '一致する候補が複数あります';
			else if (!versions.get(target)?.()) issue.reason = '照合中に引用先が変更されました';
			else if (target === source) issue.reason = '引用元自身の DOI です';
			else {
				const path = target.path.slice(0, -3);
				const alias = link[3] ?? link[4]?.replace(/\\([\\[\]])/g, '$1') ?? '';
				const alternative = markdownRefLink(path, alias, '../'.repeat(source.path.split('/').length - 1));
				const missing = !owned && resolved && !resolved[target.path] && link[2] === path;
				const next = !owned && (missing || link[1] === alternative) ? alternative : referenceLink(target, source, alias);
				if (missing) issue.reason = 'グラフ未接続・相対リンクに変更';
				const state = owned ? 'linked' : 'unresolved';
				let replacement = line.replace(link[1], () => next).replace(/<!-- papedian-path \S+ --> /, '')
					.replace(/ (?:linked|unresolved) -->$/, ' ' + state + ' -->');
				if (!owned) replacement = replacement.replace(/<!-- papedian-(?:bib|match|ref) /,
					part => '<!-- papedian-path ' + encodeURIComponent(path) + ' --> ' + part);
				if (replacement === line) {
					if (!owned && resolved && !resolved[target.path]) {
						issue.reason = 'リンク未認識。引用元の書式と索引を確認してください';
						findings.push(issue);
					}
					return line;
				}
				issue.to = target.path;
				issue.replacement = replacement;
				issue.unchanged = versions.get(target);
			}
			findings.push(issue);
			return line;
		});
	}
	return findings;
}

export async function repairCitationLinks(app: App, approved: Finding[], active = () => true) {
	if (referenceWrites.has(app)) throw new Error('別の参考文献を更新中です。');
	referenceWrites.add(app);
	let count = 0;
	try {
		const plans = new Map<TFile, Map<string, Finding>>();
		for (const row of approved) {
			if (!row.replacement) continue;
			const rows = plans.get(row.source) ?? new Map<string, Finding>();
			rows.set(row.line, row);
			plans.set(row.source, rows);
		}
		// A pull, rename or manual edit can occur while the preview is open.
		const current = await inspectCitationLinks(app);
		const valid = new Map<TFile, Map<string, Finding>>();
		for (const row of current) {
			const prior = plans.get(row.source)?.get(row.line);
			if (!row.replacement || prior?.replacement !== row.replacement || prior.to !== row.to) continue;
			const rows = valid.get(row.source) ?? new Map<string, Finding>();
			rows.set(row.line, row);
			valid.set(row.source, rows);
		}
		for (const [file, rows] of valid) {
			if (!active()) break;
			if (app.vault.getAbstractFileByPath(file.path) !== file) continue;
			await processCitations(app, file, content => mapReferenceSection(content, line => {
				const row = rows.get(line);
				if (!row?.replacement || !row.unchanged?.() || !active()) return line;
				count++;
				return row.replacement;
			}));
		}
		return count;
	} finally { referenceWrites.delete(app); }
}

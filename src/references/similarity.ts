import type { TFile } from 'obsidian';
import { isMetaNote, readNoteProperties, storedDoi } from '../metadata/note';
import { citationKey } from './citation';
import { refKey } from './ref-paths';

function words(value: string) {
	return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function grams(value: string) {
	const result = new Set<string>();
	const compact = value.replaceAll(' ', '');
	for (let i = 0; i + 2 < compact.length; i++) result.add(compact.slice(i, i + 3));
	return result;
}

export function paperInfo(file: TFile, content: string) {
	const props = readNoteProperties(content);
	const doi = storedDoi(props);
	const meta = isMetaNote(file);
	const key = typeof props.papedian_key === 'string' ? refKey(props.papedian_key) : undefined;
	const citation = typeof props.citation === 'string' ? props.citation.trim() : '';
	if (!meta && (!key || (doi ? key !== doi : !citation || key !== citationKey({ number: '', text: citation })))) return;
	const fields = new Map(Object.entries(props).map(([name, value]) => [name.toLowerCase(), value]));
	const str = (name: string) => {
		const value = fields.get(name);
		return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
	};
	const raw = fields.get('author');
	const author = Array.isArray(raw) ? raw.filter(item => typeof item === 'string').join(', ') : str('author');
	const filename = file.path.split('/').pop()!.slice(0, -3).replace(/^\((meta|ref)\)/, '');
	const title = str('title') || filename;
	const year = str('year') || citation.match(/\b(?:18|19|20)\d{2}\b/)?.[0] || '';
	const journal = str('journal');
	const normalized = words(title);
	const text = words(citation);
	const names = words(author).split(' ').filter(name => name.length > 2 && !['and', 'etal'].includes(name));
	const signature = JSON.stringify([file.path, title, author, year, journal, citation, doi, key]);
	return { file, meta, key, doi, title, author, year, journal, citation, normalized, text,
		grams: grams(normalized), names, signature };
}

export type PaperInfo = NonNullable<ReturnType<typeof paperInfo>>;

export function comparePapers(ref: PaperInfo, candidate: PaperInfo) {
	if (ref.file === candidate.file || (ref.doi && candidate.doi && ref.doi !== candidate.doi)) return;
	const a = ref.normalized;
	const b = candidate.normalized;
	if (!a || !b || /^10 \d{4,9} /.test(b)) return;
	const exact = a === b;
	const included = b.length >= 10 && (' ' + ref.text + ' ').includes(' ' + b + ' ');
	const small = ref.grams.size < candidate.grams.size ? ref.grams : candidate.grams;
	const large = small === ref.grams ? candidate.grams : ref.grams;
	let common = 0;
	for (const part of small) if (large.has(part)) common++;
	const similarity = 2 * common / (small.size + large.size || 1);
	if (!exact && !included && (small.size < 5 || similarity < 0.63)) return;
	const reasons = [exact ? '表題一致' : included ? '引用文中に表題あり' : '表題の類似度 ' + Math.round(similarity * 100) + '%'];
	let score = exact || included ? 1 : similarity;
	const tokens = new Set([...ref.names, ...ref.text.split(' ')]);
	const shared = [...new Set(candidate.names.filter(name => tokens.has(name)))];
	if (shared.length) {
		reasons.push('著者名に共通する語 ' + shared.join('・'));
		score += 0.12;
	} else if (ref.names.length && candidate.names.length) {
		reasons.push('著者名の一致なし');
		score -= 0.12;
	}
	if (ref.year && candidate.year) {
		const same = ref.year === candidate.year;
		reasons.push(same ? '出版年一致' : '出版年が異なる');
		score += same ? 0.12 : -0.12;
	}
	if (ref.journal && candidate.journal && words(ref.journal) === words(candidate.journal)) {
		reasons.push('掲載誌一致');
		score += 0.05;
	}
	return { candidate, reasons, score };
}

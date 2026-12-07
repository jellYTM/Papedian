import { Citation, citationKey } from './citation';

export interface ReferenceLine {
	ref: Citation;
	link?: string;
	unresolved?: boolean;
}

function literal(text: string) {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
		.replace(/([\\[\]*_`~|])/g, '\\$1').replace(/\s+/g, ' ');
}

// Insert into the existing top-level section, preserving other headings, code
// examples, manually written references, and the original line endings.
export function referenceSection(content: string) {
	const eol = content.includes('\r\n') ? '\r\n' : '\n';
	const lines = content.split(eol);
	let start = -1;
	let end = lines.length;
	let fence = '';
	let frontmatter = lines[0]?.trim() === '---';
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? '';
		if (frontmatter) {
			if (i > 0 && /^---\s*$/.test(line)) frontmatter = false;
			continue;
		}
		const delimiter = line.match(/^ {0,3}(`{3,}|~{3,})/u)?.[1];
		if (delimiter) {
			if (!fence) fence = delimiter;
			else if (delimiter.startsWith(fence) && line.trim() === delimiter) fence = '';
			continue;
		}
		if (fence || !/^#\s+/.test(line)) continue;
		if (start !== -1) { end = i; break; }
		if (/^#\s+References\s*#*\s*$/i.test(line)) start = i + 1;
	}
	return { lines, eol, start, end, closed: !fence && !frontmatter };
}

export function hasReferences(content: string) {
	const { lines, start, end } = referenceSection(content);
	return start >= 0 && lines.slice(start, end).some(line => !/^\s*(?:[-*+]\s*(?:\[\[\]\])?)?\s*$/.test(line));
}

export function addReferenceLines(content: string, entries: ReferenceLine[]) {
	if (!entries.length) return content;
	const sectionInfo = referenceSection(content);
	const { lines, eol } = sectionInfo;
	let { start, end } = sectionInfo;
	if (start === -1) {
		if (!sectionInfo.closed) throw new Error('閉じていないコードブロックまたはプロパティがあります。');
		if (lines[lines.length - 1]?.trim()) lines.push('');
		lines.push('# References', '');
		start = end = lines.length;
	}
	let insertion = end;
	while (insertion > start && !lines[insertion - 1]?.trim()) insertion--;
	const section = lines.slice(start, insertion);
	const originalLength = section.length;
	for (const { ref, link, unresolved } of entries) {
		const prefix = '<!-- papedian-ref ' + encodeURIComponent(citationKey(ref)) + ' ';
		const marker = prefix + (unresolved ? 'unresolved' : link ? 'linked' : 'pending') + ' -->';
		const existing = section.findIndex(line => ['linked', 'pending', 'unresolved'].some(state => line.endsWith(prefix + state + ' -->')) ||
			(line.includes(' · ' + literal(ref.text) + ' ') && line.includes('<!-- papedian-ref ') &&
				(!ref.doi || line.includes('<!-- papedian-ref text%3A') && !line.endsWith(' linked -->'))));
		const doiUrl = ref.doi ? encodeURIComponent(ref.doi).replace('%2F', '/') : '';
		const display = [link ?? '要確認', literal(ref.text), doiUrl ? `[DOI](<https://doi.org/${doiUrl}>)` : ''].filter(Boolean);
		const bib = unresolved && (ref.author || ref.year)
			? '<!-- papedian-bib ' + encodeURIComponent(JSON.stringify({ author: ref.author, year: ref.year })) + ' --> ' : '';
		const path = unresolved && link?.match(/^\[\[([^|\]]+)/)?.[1];
		const stamp = path ? '<!-- papedian-path ' + encodeURIComponent(path) + ' --> ' : '';
		const row = `- ［${ref.number}］ ${display.join(' · ')} ${stamp}${bib}${marker}`;
		if (existing >= 0) {
			const previous = section[existing] ?? '';
			if (link && (previous.endsWith(' pending -->') || previous.endsWith(' unresolved -->') &&
				(!unresolved || ref.doi && previous.includes('<!-- papedian-ref text%3A')))) section[existing] = row;
			else if (bib && unresolved && previous.endsWith(prefix + 'unresolved -->') && !previous.includes('<!-- papedian-bib ')) {
				section[existing] = previous.replace(prefix, bib + prefix);
			}
		} else if (!link || !section.some(line => line.includes(link))) {
			section.push(row);
		}
	}
	if (section.length > originalLength && insertion === end && end < lines.length) section.push('');
	return [...lines.slice(0, start), ...section, ...lines.slice(insertion)].join(eol);
}

import type { DataAdapter } from 'obsidian';

export function storageStem(name: string, adapter?: DataAdapter): string {
	let limit = 64;
	if (adapter && 'getFullPath' in adapter && typeof adapter.getFullPath === 'function') {
		const local = adapter as DataAdapter & { getFullPath(path: string): unknown };
		const assets = local.getFullPath('02_assets');
		if (typeof assets === 'string' && /^(?:[a-z]:[\\/]|\\\\)/i.test(assets)) {
			// The stem occurs twice in the longest generated path, the translation note.
			limit = Math.min(limit, Math.floor((259 - assets.length - '//(translate).md'.length) / 2));
		}
	}
	if (limit < 1) throw new Error('保管庫の絶対パスが長すぎます。短い場所に移してから取り込んでください。');
	let clean = name.normalize('NFC').replace(/[<>:"/\\|?*#[\]^\p{Cc}]/gu, '').trim().replace(/^\.+/, '').trim();
	if (!clean) clean = '無題';
	let stem = '';
	for (const character of clean) {
		if (stem.length + character.length > limit) break;
		stem += character;
	}
	stem = stem.replace(/[ .]+$/, '') || '_';
	if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem)) {
		stem = '_' + stem.slice(0, limit - 1).replace(/[ .]+$/, '');
	}
	return stem;
}

function internalLink(note: string, path: string) {
	if (!/[#[\]|^]/.test(path)) return '[[' + path + ']]';
	const relative = '../'.repeat(note.split('/').length - 1) + path.split('/').map(encodeURIComponent).join('/');
	return '[ファイル](<' + relative + '>)';
}

export function fillPaperLinks(content: string, note: string, paper: string, translation: string, originalName?: string) {
	const eol = content.includes('\r\n') ? '\r\n' : '\n';
	const lines = content.split(eol);
	let body = 0;
	if (lines[0]?.trim() === '---') {
		const end = lines.findIndex((line, i) => i > 0 && /^(?:---|\.\.\.)\s*$/.test(line));
		if (end < 0) throw new Error('メタノートのプロパティが閉じていません。');
		body = end + 1;
		if (originalName && !lines.slice(1, end).some(line => /^original_filename:/.test(line))) {
			lines.splice(end, 0, 'original_filename: ' + JSON.stringify(originalName));
			body++;
		}
	} else if (originalName) {
		lines.unshift('---', 'original_filename: ' + JSON.stringify(originalName), '---');
		body = 3;
	}
	let start = -1;
	let end = lines.length;
	let fence = '';
	const found = new Set<string>();
	const paths: Record<string, string> = { Source: paper, Translation: translation };
	for (let i = body; i < lines.length; i++) {
		const line = lines[i] ?? '';
		const delimiter = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
		if (delimiter) {
			if (!fence) fence = delimiter;
			else if (delimiter.startsWith(fence) && line.trim() === delimiter) fence = '';
			continue;
		}
		if (fence) continue;
		if (start < 0) {
			if (/^#\s+Links\s*$/i.test(line)) start = i;
			continue;
		}
		if (/^#{1,6}\s|^---\s*$/.test(line)) { end = i; break; }
		const match = line.match(/^\s*-\s+(Source|Translation):\s*(.*?)\s*$/);
		const key = match?.[1];
		if (!key) continue;
		found.add(key);
		if (!match?.[2] || match[2] === '[[]]') lines[i] = '- ' + key + ': ' + internalLink(note, paths[key]!);
	}
	const missing = Object.entries(paths).filter(([key]) => !found.has(key))
		.map(([key, path]) => '- ' + key + ': ' + internalLink(note, path));
	if (start < 0) lines.splice(body, 0, '# Links', '', ...missing, '');
	else if (missing.length) lines.splice(end, 0, ...missing, '');
	return lines.join(eol);
}

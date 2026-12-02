import { requestUrl } from 'obsidian';
import { normalizeDoi } from './doi';

export interface PaperMetadata {
	Doi: string;
	title?: string;
	author?: string[];
	year?: number;
	journal?: string;
}

function object(value: unknown): Record<string, unknown> {
	return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
}

function text(value: unknown): string | undefined {
	return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function firstText(value: unknown): string | undefined {
	return Array.isArray(value) ? text(value[0]) : undefined;
}

function publicationYear(value: unknown): number | undefined {
	const parts = object(value)['date-parts'];
	if (!Array.isArray(parts) || !Array.isArray(parts[0])) return;
	const year: unknown = parts[0][0];
	return typeof year === 'number' && Number.isInteger(year) && year > 0 ? year : undefined;
}

export function parseWork(response: unknown, doi: string): PaperMetadata {
	const work = object(object(response).message);
	if (normalizeDoi(work.DOI) !== doi) throw new Error('取得した書誌情報の DOI が一致しません。');
	const authors = Array.isArray(work.author) ? work.author.flatMap((entry: unknown) => {
		const { given, family, name } = object(entry);
		const fullName = [text(given), text(family)].filter(Boolean).join(' ') || text(name);
		return fullName ? [fullName] : [];
	}) : [];
	return {
		Doi: doi,
		title: firstText(work.title),
		author: authors.length ? authors : undefined,
		year: publicationYear(work.published) ?? publicationYear(work['published-print'])
			?? publicationYear(work['published-online']) ?? publicationYear(work.issued),
		journal: firstText(work['container-title']),
	};
}

export async function lookupRecord(doi: string) {
	const url = 'https://api.crossref.org/works/' + encodeURIComponent(doi).replace('%2F', '/');
	const response = await requestUrl({ url, headers: { Accept: 'application/json' }, throw: false });
	if (response.status === 404) throw new Error('この DOI は Crossref で見つかりませんでした。');
	if (response.status === 429) throw new Error('照会が集中しています。しばらく待ってから再試行してください。');
	if (response.status !== 200) throw new Error(`Crossref が応答エラーを返しました（HTTP ${response.status}）。`);
	const json: unknown = response.json;
	const work = parseWork(json, doi);
	return { work, references: object(object(json).message).reference };
}

export async function lookupWork(doi: string): Promise<PaperMetadata> {
	return (await lookupRecord(doi)).work;
}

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

// Crossref asks callers to stop and slow down after a 429. Callers that loop
// over many DOIs stop at this error instead of moving on to the next DOI.
export class CrossrefUnavailable extends Error {}

// The public pool allows 5 single-record requests per second, one at a time.
// Send one request at a time and wait between them to stay well below that.
export const pacing = { interval: 500 };
let queue: Promise<unknown> = Promise.resolve();
let last = 0;

function paced<T>(task: () => Promise<T>): Promise<T> {
	const run = queue.then(async () => {
		const wait = last + pacing.interval - Date.now();
		if (wait > 0) await new Promise(resolve => window.setTimeout(resolve, wait));
		try { return await task(); } finally { last = Date.now(); }
	});
	queue = run.catch(() => undefined);
	return run;
}

export async function lookupRecord(doi: string, enabled = () => true) {
	const url = 'https://api.crossref.org/works/' + encodeURIComponent(doi).replace('%2F', '/');
	const response = await paced(async () => {
		if (!enabled()) throw new Error('Crossref への照会を取り消しました。');
		try { return await requestUrl({ url, headers: { Accept: 'application/json' }, throw: false }); }
		catch (error) { throw new CrossrefUnavailable('Crossref に接続できませんでした（' + String(error) + '）。'); }
	});
	if (response.status === 404) throw new Error('この DOI は Crossref で見つかりませんでした。原本や出版社のページで DOI を確認してください。');
	if (response.status === 429) throw new CrossrefUnavailable('Crossref から照会が多すぎると通知されました（HTTP 429）。時間をおいて再実行してください。');
	if (response.status >= 500) throw new CrossrefUnavailable(`Crossref が応答できない状態です（HTTP ${response.status}）。時間をおいて再実行してください。`);
	if (response.status !== 200) throw new Error(`Crossref が応答エラーを返しました（HTTP ${response.status}）。`);
	const json: unknown = response.json;
	const work = parseWork(json, doi);
	return { work, references: object(object(json).message).reference };
}

export async function lookupWork(doi: string, enabled = () => true): Promise<PaperMetadata> {
	return (await lookupRecord(doi, enabled)).work;
}

import { App, requireApiVersion, View } from 'obsidian';
import { isReferenceNote } from '../references/library';
import { isMetaNote } from '../metadata/note';

export const paperQuery = '(path:"01_meta/" OR path:"99_refs/")';

export function graphPapers(app: App) {
	return app.vault.getMarkdownFiles().filter(file => isMetaNote(file) || isReferenceNote(file));
}

export interface YearGroup {
	query: string;
	color: { a: number; rgb: number };
}

// Graph stores RGB as one 24-bit integer. Vary the hue at fixed saturation
// and lightness so that distances along the palette reflect elapsed years.
export function hueColor(degrees: number) {
	const hue = degrees / 30;
	const channel = (offset: number) => {
		const k = (offset + hue) % 12;
		return Math.round(255 * (0.55 - 0.45 * 0.8 * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
	};
	return (channel(0) << 16) | (channel(8) << 8) | channel(4);
}

export interface YearRange { from: number; to: number }

/** Distinct 4-digit publication years of papers in the graph, oldest first. */
export function paperYears(app: App) {
	const years = new Set<number>();
	for (const file of graphPapers(app)) {
		const props = app.metadataCache.getFileCache(file)?.frontmatter ?? {};
		const year: unknown = Object.entries(props).find(([key]) => key.toLowerCase() === 'year')?.[1];
		if ((typeof year === 'number' || typeof year === 'string') && /^[1-9]\d{3}$/.test(String(year).trim())) years.add(Number(year));
	}
	return [...years].sort((a, b) => a - b);
}

// Colour runs from blue at `from` to red at `to`. Years outside the range get
// no group, so those papers keep the default node colour.
export function yearPalette(app: App, range?: YearRange) {
	const all = paperYears(app);
	if (!all.length) throw new Error('論文ノートに4桁の出版年（year）が記入された論文がありません。');
	const first = range?.from ?? all[0]!;
	const last = range?.to ?? all[all.length - 1]!;
	const sorted = all.filter(year => year >= first && year <= last);
	if (!sorted.length) throw new Error(`${first}〜${last} 年に出版された論文がありません。`);
	const groups = sorted.map(year => ({
		query: `${paperQuery} [year:${year}]`,
		color: { a: 1, rgb: hueColor(220 - 212 * (first === last ? 0.5 : (year - first) / (last - first))) },
	}));
	return { first, last, groups };
}

function matches(a: YearGroup, b: YearGroup) {
	return a.query === b.query && a.color.rgb === b.color.rgb && a.color.a === b.color.a;
}

export function mergeYearGroups(existing: YearGroup[], previous: YearGroup[], next: YearGroup[]) {
	const manual = existing.slice();
	for (const old of previous) {
		const index = manual.findIndex(group => matches(group, old));
		if (index >= 0) manual.splice(index, 1);
	}
	const generated = next.filter(group => !manual.some(other => matches(group, other)));
	return { groups: [...generated, ...manual], generated };
}

export interface GraphView {
	dataEngine?: {
		getOptions(): Record<string, unknown> & { colorGroups?: YearGroup[] };
		setOptions(options: Record<string, unknown>): void;
	};
	onOptionsChange?: () => void;
}

export async function applyYearPalette(app: App, previous: YearGroup[], range?: YearRange) {
	const palette = yearPalette(app, range);
	return { ...palette, generated: await applyGroups(app, previous, palette.groups) };
}

export async function graphOptions(app: App) {
	const workspace = app.workspace;
	const currentView = workspace.getActiveViewOfType(View);
	let leaf = currentView?.getViewType() === 'graph' ? currentView.leaf : workspace.getLeavesOfType('graph')[0];
	if (!leaf) {
		leaf = workspace.getLeaf(true);
		try {
			await leaf.setViewState({ type: 'graph', active: true });
			if (leaf.view.getViewType() !== 'graph') throw new Error('標準のグラフビューを有効にしてください。');
		} catch (error) { leaf.detach(); throw error; }
	}
	if (requireApiVersion('1.7.2')) await workspace.revealLeaf(leaf);
	else workspace.setActiveLeaf(leaf);
	// The core global graph exposes group options through its engine. Let the
	// view persist the change so a stale graph.json cannot replace live edits.
	const view = leaf.view as GraphView;
	const engine = view.dataEngine;
	if (typeof engine?.getOptions !== 'function' || typeof engine.setOptions !== 'function' || typeof view.onOptionsChange !== 'function') {
		throw new Error('このバージョンの標準グラフの色設定を取得できません。');
	}
	return { view, current: engine.getOptions(), apply(options: Record<string, unknown>) {
		engine.setOptions(options);
		view.onOptionsChange?.();
	} };
}

export async function applyGroups(app: App, previous: YearGroup[], next: YearGroup[]) {
	return setGroups(await graphOptions(app), previous, next);
}

export function setGroups(graph: Pick<Awaited<ReturnType<typeof graphOptions>>, 'current' | 'apply'>, previous: YearGroup[], next: YearGroup[]) {
	const current = graph.current.colorGroups;
	if (!Array.isArray(current) || !current.every(group => typeof group?.query === 'string' && typeof group.color?.rgb === 'number')) {
		throw new Error('標準グラフのグループ設定を読み取れません。');
	}
	const { groups, generated } = mergeYearGroups(current, previous, next);
	graph.apply({ colorGroups: groups });
	return generated;
}

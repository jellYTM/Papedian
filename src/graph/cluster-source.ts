import { App, getAllTags, TFile } from 'obsidian';
import { isMetaNote } from '../metadata/note';
import { isReferenceNote } from '../references/library';
import { ClusterConfig, resolveTopics, topicIndex } from './topics';
import { hueColor } from './year-colors';

type Index = ReturnType<typeof topicIndex>;
export type ClusterSource = 'mixed' | 'topics' | 'author';

export function minimumPapers(config: ClusterConfig) {
	return config.minPapers ?? (config.source === 'mixed' || config.source === 'author' ? 2 : 1);
}

export function paperLabels(source: ClusterSource, tags: string[], props: Record<string, unknown>, index: Index) {
	const labels = new Set<string>();
	if (source !== 'author') {
		const prefix = source === 'mixed' ? '#' : '';
		for (const topic of resolveTopics(tags, index)) labels.add(prefix + topic);
	}
	if (source !== 'topics') {
		const raw = Object.entries(props).find(([key]) => key.toLowerCase() === 'author')?.[1];
		for (const value of Array.isArray(raw) ? raw : [raw]) {
			if (typeof value === 'string' && value.trim()) labels.add(value.trim());
		}
	}
	return [...labels];
}

export function countsForClusters(file: TFile) {
	return isMetaNote(file) && !file.path.startsWith('01_meta/(ref)');
}

export function clusterColor(name: string) {
	let hash = 2166136261;
	for (const char of name.toLowerCase()) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619);
	return '#' + hueColor((hash >>> 0) % 360).toString(16).padStart(6, '0');
}

export function members<T extends { id: string }>(app: App, nodes: T[], index: Index, source: ClusterSource) {
	const groups = new Map<string, T[]>();
	const refs = new Map<string, T[]>();
	const seen = new Set<string>();
	const spellings = new Map<string, string>();
	const references: [T, TFile][] = [];

	function add(node: T, file: TFile, target: Map<string, T[]>) {
		const cache = app.metadataCache.getFileCache(file);
		if (!cache) return;
		const tags = source === 'author' ? [] : getAllTags(cache) ?? [];
		const labels = paperLabels(source, tags, cache.frontmatter ?? {}, index);
		const names = new Set<string>();
		for (const label of labels) {
			const key = label.toLowerCase();
			if (target === refs && !spellings.has(key)) continue;
			const name = spellings.get(key) ?? label;
			spellings.set(key, name);
			names.add(name);
		}
		for (const name of names) {
			const group = target.get(name) ?? [];
			group.push(node);
			target.set(name, group);
		}
	}

	// A reference must never introduce a candidate or determine its spelling.
	for (const node of nodes) {
		if (typeof node.id !== 'string' || !node.id.endsWith('.md') || seen.has(node.id)) continue;
		seen.add(node.id);
		const file = app.vault.getAbstractFileByPath(node.id);
		if (!(file instanceof TFile)) continue;
		if (countsForClusters(file)) add(node, file, groups);
		else if (isReferenceNote(file) || isMetaNote(file)) references.push([node, file]);
	}
	if (groups.size) for (const [node, file] of references) add(node, file, refs);
	return { groups, refs };
}

interface Dot { x: number; y: number; getSize?: () => number }
interface Bounds { left: number; top: number; right: number; bottom: number }

export function paintNodes(ctx: CanvasRenderingContext2D, colors: Map<Dot, string[]>, view: Bounds, nodeScale: number, rings = false) {
	const sx = ctx.canvas.width / (view.right - view.left);
	const sy = ctx.canvas.height / (view.bottom - view.top);
	if (!Number.isFinite(sx + sy) || sx <= 0 || sy <= 0) return;
	if (rings) {
		ctx.save();
		ctx.setLineDash([]);
		ctx.lineWidth = 2;
	}
	ctx.globalAlpha = 1;
	for (const [node, palette] of colors) {
		if (!(node.x >= view.left && node.x <= view.right && node.y >= view.top && node.y <= view.bottom)) continue;
		const x = (node.x - view.left) * sx, y = (node.y - view.top) * sy;
		const size = node.getSize?.() ?? 8;
		const radius = size * nodeScale * sx * 0.9;
		if (!Number.isFinite(radius) || radius <= 0) continue;
		const step = Math.PI * 2 / palette.length;
		for (let i = 0; i < palette.length; i++) {
			ctx.beginPath();
			if (!rings && palette.length > 1) ctx.moveTo(x, y);
			ctx.arc(x, y, rings ? radius / 0.9 + 2 : radius, i * step - Math.PI / 2, (i + 1) * step - Math.PI / 2);
			if (rings) {
				ctx.strokeStyle = palette[i]!;
				ctx.stroke();
			} else {
				ctx.fillStyle = palette[i]!;
				ctx.fill();
			}
		}
	}
	if (rings) ctx.restore();
}

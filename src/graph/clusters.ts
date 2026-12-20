import { App, getAllTags, Notice, TFile, View } from 'obsidian';
import type Papedian from '../main';
import { isMetaNote } from '../metadata/note';
import { isReferenceNote } from '../references/library';
import { graphOptions } from './year-colors';

interface Point { x: number; y: number }
interface GraphNode extends Point { id: string }
interface Renderer {
	containerEl: HTMLElement;
	nodes: GraphNode[];
	viewport?: { left: number; right: number; top: number; bottom: number };
}

export function clusterNames(tags: string[]) {
	const names = new Set<string>();
	for (const tag of tags) {
		const name = /^#(?:cluster|クラスタ)\/(.+)$/i.exec(tag)?.[1];
		if (name) names.add(name);
	}
	return [...names];
}

// Keep references to the moving nodes. Only the tagged subset needs frequent updates.
function members(app: App, nodes: GraphNode[]) {
	const groups = new Map<string, GraphNode[]>();
	for (const node of nodes) {
		if (typeof node.id !== 'string' || !node.id.endsWith('.md')) continue;
		const file = app.vault.getAbstractFileByPath(node.id);
		if (!(file instanceof TFile) || !(isMetaNote(file) || isReferenceNote(file))) continue;
		const cache = app.metadataCache.getFileCache(file);
		if (!cache) continue;
		for (const name of clusterNames(getAllTags(cache) ?? [])) {
			const group = groups.get(name) ?? [];
			group.push(node);
			groups.set(name, group);
		}
	}
	return groups;
}

export function clusterCenters(groups: Map<string, Point[]>, viewport: Renderer['viewport'], width: number, height: number) {
	const centers = new Map<string, Point>();
	if (!viewport || !width || !height) return centers;
	const { left, top, right, bottom } = viewport;
	if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) return centers;
	for (const [name, nodes] of groups) {
		let x = 0, y = 0, count = 0;
		for (const node of nodes) {
			if (!(node.x >= left && node.x <= right && node.y >= top && node.y <= bottom)) continue;
			x += (node.x - left) * width / (right - left);
			y += (node.y - top) * height / (bottom - top);
			count++;
		}
		if (count) centers.set(name, { x: x / count, y: y / count });
	}
	return centers;
}

class Labels {
	private layer: HTMLElement;
	private labels = new Map<string, HTMLElement>();
	private groups = new Map<string, GraphNode[]>();
	private refreshAt = 0;

	constructor(readonly renderer: Renderer) {
		this.layer = renderer.containerEl.createDiv({ cls: 'papedian-cluster-layer' });
	}

	remove() { this.layer.remove(); }

	draw(app: App) {
		const width = this.layer.clientWidth, height = this.layer.clientHeight;
		if (!width || !height) return;
		const now = Date.now();
		if (now >= this.refreshAt) {
			this.groups = members(app, this.renderer.nodes);
			this.refreshAt = now + 1500;
		}
		const centers = clusterCenters(this.groups, this.renderer.viewport, width, height);
		for (const [name, el] of this.labels) {
			if (centers.has(name)) continue;
			el.remove();
			this.labels.delete(name);
		}
		for (const name of centers.keys()) {
			if (!this.labels.has(name)) this.labels.set(name, this.layer.createDiv({ text: name }));
		}
		const placed: Point[] = [];
		for (const [name, el] of this.labels) {
			const center = centers.get(name)!;
			const x = Math.clamp(Math.round(center.x), Math.min(90, width / 2), Math.max(width - 90, width / 2));
			// Prefer a spot just above the papers. Stack overlapping topics vertically.
			let y = Math.clamp(Math.round(center.y) - 28, 18, Math.max(18, height - 18));
			const occupied = (v: number) => placed.some(p => Math.abs(p.x - x) < 180 && Math.abs(p.y - v) < 36);
			if (occupied(y)) {
				for (let delta = 36; delta < height; delta += 36) {
					if (y + delta <= height - 18 && !occupied(y + delta)) { y += delta; break; }
					if (y - delta >= 18 && !occupied(y - delta)) { y -= delta; break; }
				}
			}
			placed.push({ x, y });
			el.setCssProps({ '--cluster-x': x + 'px', '--cluster-y': y + 'px' });
		}
	}
}

export function registerClusters(plugin: Papedian) {
	const layers = new Map<View, Labels>();
	let timer: number | undefined;
	let active = true;
	const stop = () => {
		window.clearInterval(timer);
		timer = undefined;
		for (const layer of layers.values()) layer.remove();
		layers.clear();
	};
	const update = () => {
		const visible = new Set<View>();
		for (const { view } of plugin.app.workspace.getLeavesOfType('graph')) {
			const renderer = (view as View & { renderer?: Renderer }).renderer;
			if (!renderer?.containerEl?.isConnected || !Array.isArray(renderer.nodes)) continue;
			visible.add(view);
			let layer = layers.get(view);
			if (layer?.renderer !== renderer) {
				layer?.remove();
				layer = new Labels(renderer);
				layers.set(view, layer);
			}
			layer.draw(plugin.app);
		}
		for (const [view, layer] of layers) {
			if (visible.has(view)) continue;
			layer.remove();
			layers.delete(view);
		}
	};
	const start = () => {
		if (timer !== undefined || !active) return;
		timer = window.setInterval(() => {
			try { update(); } catch (error) { stop(); new Notice('クラスタ名の表示を停止しました。' + String(error)); }
		}, 100);
	};
	plugin.register(() => { active = false; stop(); });
	if (plugin.settings.showClusters) start();
	plugin.addCommand({
		id: 'toggle-graph-clusters',
		name: '【グラフの表示】タグからクラスタ名を表示・非表示にする',
		callback: async () => {
			try {
				const enable = !plugin.settings.showClusters;
				if (enable) await graphOptions(plugin.app);
				if (!active) return;
				plugin.settings.showClusters = enable;
				if (enable) start();
				else stop();
				await plugin.saveSettings();
				new Notice(enable ? 'クラスタ名を表示します。論文に #cluster/クラゲ などのタグを付けてください。' : 'クラスタ名を非表示にしました。');
			} catch (error) { new Notice(String(error)); }
		},
	});
}

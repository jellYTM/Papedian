import { App, getAllTags, Notice, TFile, View } from 'obsidian';
import type Papedian from '../main';
import { isMetaNote } from '../metadata/note';
import { isReferenceNote } from '../references/library';
import { ClusterLines } from './lines';
import { ClusterConfig, resolveTopics, topicIndex, zoomLevel } from './topics';
import { TopicModal } from './topic-modal';
import { graphOptions } from './year-colors';

interface Point { x: number; y: number }
interface GraphNode extends Point { id: string }
interface Renderer {
	containerEl: HTMLElement;
	nodes: GraphNode[];
	scale?: number;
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
function members(app: App, nodes: GraphNode[], index: ReturnType<typeof topicIndex>) {
	const groups = new Map<string, GraphNode[]>();
	for (const node of nodes) {
		if (typeof node.id !== 'string' || !node.id.endsWith('.md')) continue;
		const file = app.vault.getAbstractFileByPath(node.id);
		if (!(file instanceof TFile) || !(isMetaNote(file) || isReferenceNote(file))) continue;
		const cache = app.metadataCache.getFileCache(file);
		if (!cache) continue;
		for (const name of resolveTopics(getAllTags(cache) ?? [], index)) {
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
	private lines: ClusterLines;
	private index?: ReturnType<typeof topicIndex>;
	private level?: number;

	constructor(readonly renderer: Renderer, private config: ClusterConfig) {
		this.layer = renderer.containerEl.createDiv({ cls: 'papedian-cluster-layer' });
		this.layer.toggleClass('has-hover', config.lines === 'hover');
		this.layer.toggleClass('has-fade', config.fade);
		this.lines = new ClusterLines(this.layer);
	}

	remove() { this.layer.remove(); }

	draw(app: App) {
		const width = this.layer.clientWidth, height = this.layer.clientHeight;
		if (!width || !height) return;
		const now = Date.now();
		const level = zoomLevel(this.config, this.renderer.scale ?? 1);
		if (!this.index || level !== this.level) {
			this.level = level;
			this.index = topicIndex(this.config, level);
			this.refreshAt = 0;
		}
		if (now >= this.refreshAt) {
			this.groups = members(app, this.renderer.nodes, this.index);
			this.refreshAt = now + 1500;
		}
		const centers = clusterCenters(this.groups, this.renderer.viewport, width, height);
		for (const [name, el] of this.labels) {
			if (centers.has(name)) continue;
			el.remove();
			this.labels.delete(name);
		}
		for (const name of centers.keys()) {
			if (this.labels.has(name)) continue;
			const el = this.layer.createDiv({ text: name });
			if (this.config.lines === 'hover') this.lines.bind(el, name);
			this.labels.set(name, el);
		}
		const placed: Point[] = [];
		const positions = new Map<string, Point>();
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
			positions.set(name, { x, y });
			el.setCssProps({ '--cluster-x': x + 'px', '--cluster-y': y + 'px' });
		}
		this.lines.draw(this.config, this.labels, positions, this.groups, this.index.relations, this.renderer.viewport);
	}
}

export function registerClusters(plugin: Papedian, show: (modal: TopicModal) => void) {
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
				layer = new Labels(renderer, plugin.clusters);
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
	plugin.refreshClusters = () => {
		stop();
		if (plugin.settings.showClusters) start();
	};
	plugin.register(() => { active = false; stop(); delete plugin.refreshClusters; });
	plugin.addCommand({ id: 'manage-graph-clusters', name: '【グラフの表示】クラスタの階層・タグ・接続線を管理する',
		callback: () => show(new TopicModal(plugin)) });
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
				new Notice(enable ? 'クラスタ名を表示します。タグと階層はクラスタ管理で設定できます。' : 'クラスタ名を非表示にしました。');
			} catch (error) { new Notice(String(error)); }
		},
	});
}

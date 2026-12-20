import { App, Notice, View } from 'obsidian';
import type Papedian from '../main';
import { VisibleGroups } from './visible-groups';
import { clusterColor, ClusterSource, members, minimumPapers } from './cluster-source';
import { LabelLayout, Placement } from './label-layout';
import { ClusterLines } from './lines';
import { ClusterConfig, topicIndex, zoomLevel } from './topics';
import { TopicModal } from './topic-modal';
import { graphOptions } from './year-colors';

interface Point { x: number; y: number }
interface GraphNode extends Point { id: string }
interface Renderer {
	containerEl: HTMLElement;
	nodes: GraphNode[];
	scale?: number;
	nodeScale?: number;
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

export function clusterCenters(groups: Map<string, Point[]>, viewport: Renderer['viewport'], width: number, height: number, limit = Infinity) {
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
		if (centers.size >= limit) break;
	}
	return centers;
}

class Labels {
	private layer: HTMLElement;
	private labels = new Map<string, HTMLElement>();
	private visible = new VisibleGroups<GraphNode>();
	private relations = new Map<string, Set<string>>();
	private refreshAt = 0;
	private layout = new LabelLayout();
	private positions = new Map<string, Placement>();
	private frame?: number;
	private lastView?: Renderer['viewport'];
	private lastWidth = 0;
	private lastHeight = 0;
	private lines: ClusterLines;
	private index?: ReturnType<typeof topicIndex>;
	private level?: number;
	private source?: ClusterSource;

	constructor(readonly renderer: Renderer, private config: ClusterConfig) {
		this.layer = renderer.containerEl.createDiv({ cls: 'papedian-cluster-layer' });
		this.layer.toggleClass('has-hover', config.lines === 'hover');
		this.layer.toggleClass('has-fade', config.fade);
		this.lines = new ClusterLines(this.layer);
	}

	start(app: App) {
		const tick = () => {
			try {
				this.draw(app);
				this.frame = this.layer.win.requestAnimationFrame(tick);
			} catch (error) {
				this.remove();
				new Notice('クラスタ名の表示を停止しました。' + String(error));
			}
		};
		tick();
	}

	remove() {
		if (this.frame !== undefined) this.layer.win.cancelAnimationFrame(this.frame);
		this.layer.remove();
	}

	draw(app: App) {
		const width = this.layer.clientWidth, height = this.layer.clientHeight;
		if (!width || !height) return;
		const now = Date.now();
		const scale = this.renderer.scale ?? 1;
		const source = this.config.source ?? 'topics';
		const level = source === 'author' ? -1 : zoomLevel(this.config, scale);
		if (source !== this.source) {
			this.source = source;
			this.index = undefined;
			this.refreshAt = 0;
		}
		if (!this.index || level !== this.level) {
			this.level = level;
			this.index = source === 'author'
				? { tags: new Map(), relations: new Map() } : topicIndex(this.config, level);
			this.relations = source === 'mixed'
				? new Map([...this.index.relations].map(([name, parents]) =>
					['#' + name, new Set([...parents].map(parent => '#' + parent))]))
				: this.index.relations;
			this.refreshAt = 0;
		}
		const viewport = this.renderer.viewport;
		if (now < this.refreshAt && this.lastView === viewport && this.lastWidth === width &&
			this.lastHeight === height && !this.lines.dirty) return;
		this.lastView = viewport;
		this.lastWidth = width;
		this.lastHeight = height;
		const minimum = minimumPapers(this.config);
		if (now >= this.refreshAt) {
			const result = members(app, this.renderer.nodes, this.index, source);
			this.visible.reset(result.groups, minimum, result.refs);
			this.refreshAt = now + 1500;
		}
		this.visible.update(viewport, this.config.labelLimit ?? 8, minimum, !!this.config.colorNodes);
		const centers = clusterCenters(this.visible.groups, viewport, width, height);
		for (const [name, el] of this.labels) {
			if (centers.has(name)) continue;
			el.remove();
			this.labels.delete(name);
		}
		for (const name of centers.keys()) {
			const count = this.visible.counts.get(name);
			const title = name + ' · 画面内のメタノート ' + count + ' 件';
			const current = this.labels.get(name);
			if (current) {
				if (current.title !== title) current.title = title;
				continue;
			}
			const el = this.layer.createDiv({ text: name, attr: { title } });
			if (this.config.colorNodes) {
				el.addClass('has-cluster-color');
				el.setCssProps({ '--papedian-cluster-color': clusterColor(name) });
			}
			if (this.config.lines === 'hover') this.lines.bind(el, name);
			this.labels.set(name, el);
		}
		const positions = new Map<string, Placement>();
		if (centers.size && viewport) {
			this.layout.reset(this.renderer.nodes, viewport, width, height, this.renderer.nodeScale);
			for (const [name, el] of this.labels) {
				const pos = this.layout.place(centers.get(name)!, el.offsetWidth, el.offsetHeight, this.positions.get(name));
				positions.set(name, pos);
			}
			for (const [name, pos] of positions) {
				const el = this.labels.get(name)!;
				const last = this.positions.get(name);
				if (last?.crowded !== pos.crowded) el.toggleClass('is-crowded', pos.crowded);
				if (last?.x !== pos.x || last.y !== pos.y) {
					el.setCssProps({ '--cluster-x': pos.x + 'px', '--cluster-y': pos.y + 'px' });
				}
			}
		}
		this.positions = positions;
		this.lines.draw(this.config, this.labels, positions, this.visible.linked, this.relations, viewport, this.visible.colors, this.renderer.nodeScale ?? 1);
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
				layer.start(plugin.app);
			}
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
		}, 300);
	};
	plugin.refreshClusters = () => {
		stop();
		if (plugin.settings.showClusters) start();
	};
	plugin.register(() => { active = false; stop(); delete plugin.refreshClusters; });
	plugin.addMenuCommand({ id: 'manage-graph-clusters', name: '【グラフの表示】クラスタの階層・タグ・接続線を管理する',
		callback: () => show(new TopicModal(plugin)) });
	if (plugin.settings.showClusters) start();
	plugin.addMenuCommand({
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

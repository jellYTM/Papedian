import { paintNodes } from './cluster-source';
import type { ClusterConfig } from './topics';

interface Point { x: number; y: number }
interface Viewport { left: number; top: number; right: number; bottom: number }

export class ClusterLines {
	dirty = true;
	private canvas: HTMLCanvasElement;
	private selected?: string;
	private hovered?: string;

	constructor(private layer: HTMLElement) {
		this.canvas = layer.createEl('canvas', { attr: { 'aria-hidden': 'true' } });
	}

	bind(el: HTMLElement, name: string) {
		el.tabIndex = 0;
		el.setAttribute('role', 'button');
		el.onpointerenter = e => { this.dirty = true; if (e.pointerType !== 'touch') this.hovered = name; };
		el.onpointerleave = () => { this.dirty = true; this.hovered = undefined; };
		el.onclick = () => { this.dirty = true; this.selected = this.selected === name ? undefined : name; };
		el.onkeydown = e => {
			if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); }
			if (e.key === 'Escape') { this.selected = undefined; this.dirty = true; }
		};
	}

	draw(c: ClusterConfig, labels: Map<string, HTMLElement>, positions: Map<string, Point>,
		groups: Map<string, Point[]>, relations: Map<string, Set<string>>, viewport: Viewport | undefined,
		colors: Map<Point, string[]>, nodeScale: number) {
		if (this.selected && !positions.has(this.selected)) this.selected = undefined;
		if (this.hovered && !positions.has(this.hovered)) this.hovered = undefined;
		const current = this.hovered ?? this.selected;
		for (const [name, el] of labels) {
			if (c.lines !== 'hover' || !this.dirty && el.hasAttribute('aria-pressed')) continue;
			el.toggleClass('is-selected', name === this.selected);
			el.setAttribute('aria-pressed', String(name === this.selected));
		}
		this.dirty = false;
		if (!viewport || (!colors.size && !c.relations && (c.lines === 'off' || (c.lines === 'hover' && !current)))) {
			this.canvas.hide();
			return;
		}
		this.canvas.show();
		const width = this.layer.clientWidth, height = this.layer.clientHeight;
		const canvas = this.canvas;
		if (canvas.width !== width) canvas.width = width;
		if (canvas.height !== height) canvas.height = height;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		ctx.clearRect(0, 0, width, height);
		ctx.strokeStyle = this.layer.win.getComputedStyle(this.layer).color;
		ctx.globalAlpha = 0.65;
		ctx.setLineDash([4, 4]);
		ctx.beginPath();
		const { left, right, top, bottom } = viewport;
		for (const [name, pos] of positions) {
			if (c.lines !== 'always' && !(c.lines === 'hover' && name === current)) continue;
			for (const p of groups.get(name) ?? []) {
				if (!(p.x >= left && p.x <= right && p.y >= top && p.y <= bottom)) continue;
				ctx.moveTo(pos.x, pos.y);
				ctx.lineTo((p.x - left) * width / (right - left), (p.y - top) * height / (bottom - top));
			}
		}
		ctx.stroke();
		if (colors.size) {
			paintNodes(ctx, colors, viewport, nodeScale);
			ctx.globalAlpha = 0.65;
		}
		if (!c.relations) return;
		ctx.setLineDash([8, 3, 2, 3]);
		ctx.lineWidth = 2;
		ctx.beginPath();
		for (const [name, parents] of relations) {
			const child = positions.get(name);
			if (!child) continue;
			for (const id of parents) {
				const parent = positions.get(id);
				if (!parent) continue;
				ctx.moveTo(child.x, child.y);
				ctx.lineTo(parent.x, parent.y);
			}
		}
		ctx.stroke();
		ctx.lineWidth = 1;
	}
}

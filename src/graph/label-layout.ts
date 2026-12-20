interface Point { x: number; y: number }
interface Viewport { left: number; top: number; right: number; bottom: number }
interface Dot extends Point { getSize?: () => number }
export interface Placement extends Point { dx: number; dy: number; crowded: boolean }

const cell = 8;
const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));

// Summed areas keep each candidate check constant-time, even in a dense graph.
export class LabelLayout {
	private grid = new Float64Array(0);
	private cols = 0;
	private rows = 0;
	private width = 0;
	private height = 0;
	private labels: { x: number; y: number; w: number; h: number }[] = [];

	reset(nodes: Dot[], view: Viewport, width: number, height: number, nodeScale = 1) {
		this.width = width;
		this.height = height;
		this.labels.length = 0;
		const cols = this.cols = Math.ceil(width / cell) + 1;
		const rows = this.rows = Math.ceil(height / cell) + 1;
		if (this.grid.length < cols * rows) this.grid = new Float64Array(cols * rows);
		const grid = this.grid;
		grid.fill(0, 0, cols * rows);
		const sx = width / (view.right - view.left), sy = height / (view.bottom - view.top);
		for (const node of nodes) {
			const x = (node.x - view.left) * sx, y = (node.y - view.top) * sy;
			if (!Number.isFinite(x + y)) continue;
			const size = typeof node.getSize === 'function' ? node.getSize() * nodeScale * sx : 8;
			const r = (Number.isFinite(size) ? Math.max(2, size) : 8) + 2;
			const l = clamp(Math.floor((x - r) / cell), cols - 1);
			const t = clamp(Math.floor((y - r) / cell), rows - 1);
			const right = clamp(Math.ceil((x + r) / cell), cols - 1);
			const bottom = clamp(Math.ceil((y + r) / cell), rows - 1);
			for (let j = t + 1; j <= bottom; j++) grid.fill(1, j * cols + l + 1, j * cols + right + 1);
		}
		for (let row = cols; row < cols * rows; row += cols) {
			let sum = 0;
			for (let i = row + 1; i < row + cols; i++) {
				sum += grid[i]!;
				grid[i] = sum + grid[i - cols]!;
			}
		}
	}

	private occupied(x: number, y: number, w: number, h: number) {
		const l = clamp(Math.floor((x - w) / cell), this.cols - 1);
		const r = clamp(Math.ceil((x + w) / cell), this.cols - 1);
		const t = clamp(Math.floor((y - h) / cell), this.rows - 1) * this.cols;
		const b = clamp(Math.ceil((y + h) / cell), this.rows - 1) * this.cols;
		const g = this.grid;
		return g[b + r]! - g[b + l]! - g[t + r]! + g[t + l]!;
	}

	place(center: Point, width: number, height: number, previous?: Placement): Placement {
		const w = Math.min(width / 2 + 3, this.width / 2), h = Math.min(height / 2 + 3, this.height / 2);
		let best = Infinity;
		let result: Placement = { ...center, dx: 0, dy: 0, crowded: true };
		const trySpot = (dx: number, dy: number, stable = false) => {
			const x = w + clamp(center.x + dx - w, this.width - 2 * w);
			const y = h + clamp(center.y + dy - h, this.height - 2 * h);
			const count = this.occupied(x, y, w, h);
			const overlap = this.labels.some(p => Math.abs(p.x - x) < p.w + w && Math.abs(p.y - y) < p.h + h);
			const cost = (overlap ? 1e7 : 0) + count * 1000 + Math.hypot(dx, dy) - (stable ? 20 : 0);
			if (cost < best) {
				best = cost;
				result = { x, y, dx, dy, crowded: count > 0 || overlap };
			}
		};
		// Reuse the offset from the center so that small movements don't flip sides.
		if (previous) trySpot(previous.dx, previous.dy, true);
		for (let radius = 32; radius <= 144 && best > radius; radius += 16) {
			for (let i = 0; i < 12; i++) {
				const angle = i * Math.PI / 6;
				trySpot(Math.round(Math.sin(angle) * radius), -Math.round(Math.cos(angle) * radius));
				if (best <= radius) break;
			}
		}
		this.labels.push({ ...result, w, h });
		return result;
	}
}

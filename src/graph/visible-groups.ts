import { clusterColor } from './cluster-source';
import { refine } from './refine';

interface Dot { x: number; y: number }
interface Bounds { left: number; top: number; right: number; bottom: number }
interface Group<T> { name: string; nodes: T[]; count: number }

// Recount only when a paper crosses the viewport boundary. Panning can still
// move labels every frame without sorting thousands of authors every frame.
export class VisibleGroups<T extends Dot> {
	private papers: { node: T; groups: Group<T>[]; visible: boolean }[] = [];
	private candidates: Group<T>[] = [];
	private previous = new Set<string>();
	private changed = true;
	private parents?: Map<string, Set<string>>;
	private refs = new Map<string, T[]>();
	groups = new Map<string, T[]>();
	linked = new Map<string, T[]>();
	colors = new Map<T, string[]>();
	counts = new Map<string, number>();

	reset(groups: Map<string, T[]>, minimum: number, refs = new Map<string, T[]>(), parents?: Map<string, Set<string>>) {
		this.parents = parents;
		this.refs = refs;
		const memberships = new Map<T, Group<T>[]>();
		this.candidates = [];
		for (const [name, nodes] of groups) {
			if (nodes.length < minimum) continue;
			const group = { name, nodes, count: 0 };
			this.candidates.push(group);
			for (const node of nodes) {
				const list = memberships.get(node) ?? [];
				list.push(group);
				memberships.set(node, list);
			}
		}
		this.papers = Array.from(memberships, ([node, groups]) => ({ node, groups, visible: false }));
		this.groups.clear();
		this.changed = true;
	}

	update(view: Bounds | undefined, limit: number, minimum: number, color: boolean) {
		const inside = ({ x, y }: T) => !!view && x >= view.left && x <= view.right && y >= view.top && y <= view.bottom;
		for (const paper of this.papers) {
			const visible = inside(paper.node);
			if (paper.visible === visible) continue;
			paper.visible = visible;
			this.changed = true;
			for (const group of paper.groups) group.count += visible ? 1 : -1;
		}
		if (!this.changed) return;
		this.changed = false;
		// Maintain only the best N candidates. Resolve ties in favor of existing labels.
		let ranked: Group<T>[] = [];
		const before = (a: Group<T>, b: Group<T>) => {
			if (a.count !== b.count) return a.count > b.count;
			const wasShown = this.previous.has(a.name), otherShown = this.previous.has(b.name);
			return wasShown === otherShown ? a.name < b.name : wasShown;
		};
		for (const group of this.candidates) {
			if (this.parents?.has(group.name)) continue;
			if (group.count < minimum || (ranked.length === limit && !before(group, ranked[limit - 1]!))) continue;
			let low = 0, high = ranked.length;
			while (low < high) {
				const mid = (low + high) >>> 1;
				if (before(group, ranked[mid]!)) high = mid;
				else low = mid + 1;
			}
			ranked.splice(low, 0, group);
			if (ranked.length > limit) ranked.pop();
		}
		if (this.parents?.size) ranked = refine(ranked, this.candidates, this.parents, minimum, limit, inside, before);
		if (ranked.length > 0 && ranked.length === this.groups.size && ranked.every(g => this.groups.has(g.name))) {
			for (const group of ranked) this.counts.set(group.name, group.count);
			return;
		}
		this.previous = new Set(ranked.map(g => g.name));
		this.groups.clear();
		this.linked.clear();
		this.colors.clear();
		this.counts.clear();
		for (const { name, nodes, count } of ranked) {
			this.groups.set(name, nodes);
			this.counts.set(name, count);
			const linked = nodes.concat(this.refs.get(name) ?? []);
			this.linked.set(name, linked);
			if (!color) continue;
			const tint = clusterColor(name);
			for (const node of linked) {
				const palette = this.colors.get(node) ?? [];
				palette.push(tint);
				this.colors.set(node, palette);
			}
		}
	}
}

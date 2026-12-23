interface Node { id: string; x: number; y: number; getSize?: () => number }
interface Bounds { left: number; top: number; right: number; bottom: number }

export function sonarPosition(node: Node, view: Bounds, width: number, height: number, scale: number) {
	const x = (node.x - view.left) * width / (view.right - view.left);
	const y = (node.y - view.top) * height / (view.bottom - view.top);
	if (!(x >= 0 && x <= width && y >= 0 && y <= height)) return;
	const size = (node.getSize?.() ?? 8) * scale * width / (view.right - view.left);
	return { x, y, radius: Math.max(10, size + 5) };
}

// Keep the moving marker separate from the label layout and the canvas.
export class Sonar {
	private marker?: HTMLElement;
	private target?: Node;
	private retryAt = 0;
	private last = '';
	private path?: string;

	constructor(private layer: HTMLElement) {}

	draw(path: string | undefined, nodes: Node[], view: Bounds | undefined, width: number, height: number, scale: number, now: number) {
		if (!path || !view || path !== this.path) {
			this.path = path;
			this.marker?.remove();
			this.marker = this.target = undefined;
			this.last = '';
			this.retryAt = 0;
			if (!path || !view) return;
		}
		if (now >= this.retryAt || (this.target && this.target.id !== path)) {
			this.target = nodes.find(n => n.id === path);
			this.retryAt = now + (this.target ? 1000 : 250);
		}
		const pos = this.target && sonarPosition(this.target, view, width, height, scale);
		if (!pos) {
			this.marker?.hide();
			this.last = '';
			return;
		}
		const key = pos.x + ',' + pos.y + ',' + pos.radius;
		if (key === this.last) return;
		this.last = key;
		this.marker ??= this.layer.createSpan({ cls: 'papedian-sonar', attr: { 'aria-hidden': 'true' } });
		this.marker.show();
		this.marker.setCssProps({ '--sonar-x': pos.x + 'px', '--sonar-y': pos.y + 'px', '--sonar-radius': pos.radius + 'px' });
	}
}

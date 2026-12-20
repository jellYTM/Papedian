export interface Topic {
	id: string;
	name: string;
	parents: string[];
	tags: string[];
	checked: boolean;
}

export const tagKey = (tag: string) => tag.trim().replace(/^#/, '').toLowerCase();

export interface ClusterConfig {
	topics: Topic[];
	source?: import('./cluster-source').ClusterSource;
	colorNodes?: boolean;
	labelLimit?: number;
	minPapers?: number;
	auto: boolean;
	thresholds: number[];
	lines: 'off' | 'hover' | 'always';
	ancestors: boolean;
	relations: boolean;
	fade: boolean;
}

export function defaultClusters(): ClusterConfig {
	return { topics: [], source: 'mixed', auto: true, thresholds: [0.5, 1, 2], lines: 'hover', ancestors: false, relations: false, fade: true };
}

export function uid() {
	return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
}

function strings(value: unknown): value is string[] {
	return Array.isArray(value) && value.every(v => typeof v === 'string' && v.trim());
}

export function checkedConfig(input: unknown): ClusterConfig {
	// Accept previously saved modes without changing the original history files.
	const legacy = input as { source?: string; property?: string; authorZoom?: number };
	let c = input as ClusterConfig;
	if (legacy?.source === 'hybrid' || legacy?.source === 'property') {
		const source = legacy.source === 'property' && typeof legacy.property === 'string' ? legacy.property.toLowerCase() : undefined;
		c = { ...c, source: source === 'author' ? 'author' : source === 'tags' ? 'topics' : 'mixed' };
		delete (c as typeof legacy).property;
		delete (c as typeof legacy).authorZoom;
	}
	if (!c || !Array.isArray(c.topics) || !['off', 'hover', 'always'].includes(c.lines) ||
		![c.auto, c.ancestors, c.relations, c.fade].every(v => typeof v === 'boolean')) throw new Error('クラスタ設定を確認してください。');
	if (c.source !== undefined && !['mixed', 'topics', 'author'].includes(c.source) ||
		c.colorNodes !== undefined && typeof c.colorNodes !== 'boolean') throw new Error('分類方法を確認してください。');
	if (c.labelLimit !== undefined && (!Number.isSafeInteger(c.labelLimit) || c.labelLimit < 1 || c.labelLimit > 100)) {
		throw new Error('表示上限を1〜100の整数で指定してください。');
	}
	if (c.minPapers !== undefined && (!Number.isSafeInteger(c.minPapers) || c.minPapers < 1)) {
		throw new Error('最少論文数を1以上の整数で指定してください。');
	}
	if (!Array.isArray(c.thresholds) || !c.thresholds.length ||
		c.thresholds.some((n, i) => !Number.isFinite(n) || n <= (c.thresholds[i - 1] ?? 0))) {
		throw new Error('倍率を小さい順に正の数で指定してください。');
	}
	const ids = new Map<string, Topic>();
	const names = new Set<string>();
	for (const t of c.topics) {
		if (!t || !strings([t.id, t.name]) || !strings(t.parents) || !strings(t.tags) || typeof t.checked !== 'boolean' ||
			ids.has(t.id) || names.has(t.name)) throw new Error('クラスタ名は空欄や重複を避けてください。');
		ids.set(t.id, t);
		names.add(t.name);
	}
	const done = new Set<string>(), visiting = new Set<string>();
	function visit(id: string) {
		if (done.has(id)) return;
		const t = ids.get(id);
		if (!t || visiting.has(id)) throw new Error('親が存在しないか、親子関係が循環しています。');
		visiting.add(id);
		t.parents.forEach(visit);
		visiting.delete(id);
		done.add(id);
	}
	ids.forEach(t => visit(t.id));
	return c;
}

export function zoomLevel(config: ClusterConfig, scale: number) {
	return config.auto ? config.thresholds.filter(n => scale >= n).length : -1;
}

// Track reachable depths, not every path through a multi-parent hierarchy.
export function topicIndex(config: ClusterConfig, level: number) {
	const children = new Map<string, Topic[]>();
	for (const t of config.topics) {
		for (const parent of t.parents) {
			const list = children.get(parent) ?? [];
			list.push(t);
			children.set(parent, list);
		}
	}
	const tags = new Map<string, Set<string>>();
	const relations = new Map<string, Set<string>>();
	const seen = new Map<string, Set<string>>();
	const byId = new Map(config.topics.map(t => [t.id, t]));
	const covered = new Map<string, boolean>();
	// In manual mode a checked ancestor wins even if a second path skips it.
	function selectedAbove(t: Topic): boolean {
		if (!covered.has(t.id)) covered.set(t.id, t.parents.some(id => {
			const p = byId.get(id)!;
			return p.checked || selectedAbove(p);
		}));
		return covered.get(t.id)!;
	}
	function walk(t: Topic, depth: number, parent: string) {
		if (config.auto && !t.checked) return;
		const here = config.auto ? depth <= level : t.checked && (config.ancestors || !selectedAbove(t));
		const name = here && (!parent || config.ancestors || config.auto) ? t.name : parent;
		if (name && parent && name !== parent && config.ancestors) {
			const set = relations.get(name) ?? new Set<string>();
			set.add(parent);
			relations.set(name, set);
		}
		const key = JSON.stringify([config.auto ? Math.min(depth, level + 1) : 0, name]);
		const states = seen.get(t.id) ?? new Set<string>();
		if (states.has(key)) return;
		states.add(key);
		seen.set(t.id, states);
		// Derive the implicit tag at lookup time so a rename preserves only explicit aliases.
		for (const tag of [t.name, ...t.tags]) {
			const id = tagKey(tag);
			const labels = tags.get(id) ?? new Set<string>();
			if (name) labels.add(name);
			tags.set(id, labels);
		}
		for (const child of children.get(t.id) ?? []) walk(child, depth + 1, name);
	}
	for (const t of config.topics) {
		for (const tag of [t.name, ...t.tags]) tags.set(tagKey(tag), new Set());
	}
	for (const t of config.topics) if (!t.parents.length) walk(t, 0, '');
	return { tags, relations };
}

export function resolveTopics(tags: string[], index: ReturnType<typeof topicIndex>) {
	const labels = new Set<string>();
	for (const tag of tags) {
		const names = index.tags.get(tagKey(tag));
		if (names) names.forEach(name => labels.add(name));
		else {
			const name = /^#(?:cluster|クラスタ)\/(.+)$/i.exec(tag)?.[1];
			if (name) labels.add(name);
		}
	}
	for (const label of labels) index.relations.get(label)?.forEach(p => labels.add(p));
	return [...labels];
}

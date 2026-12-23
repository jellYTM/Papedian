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
	lines: 'off' | 'hover' | 'always';
	fade: boolean;
}

export function defaultClusters(): ClusterConfig {
	return { topics: [], source: 'mixed', lines: 'hover', fade: true };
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
		typeof c.fade !== 'boolean') throw new Error('クラスタ設定を確認してください。');
	if (c.source !== undefined && !['mixed', 'topics', 'author'].includes(c.source) ||
		c.colorNodes !== undefined && typeof c.colorNodes !== 'boolean') throw new Error('分類方法を確認してください。');
	if (c.labelLimit !== undefined && (!Number.isSafeInteger(c.labelLimit) || c.labelLimit < 1 || c.labelLimit > 100)) {
		throw new Error('表示上限を1〜100の整数で指定してください。');
	}
	if (c.minPapers !== undefined && (!Number.isSafeInteger(c.minPapers) || c.minPapers < 1)) {
		throw new Error('最少論文数を1以上の整数で指定してください。');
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
	// Historic settings may have a free-form display name. Pick an actual tag
	// from the saved set and keep the old implicit spelling as an alias.
	const result = { ...c };
	if ('auto' in c) result.topics = c.topics.map(t => {
		const name = t.tags.find(tag => tagKey(tag) === tagKey(t.name)) ?? t.tags[0] ?? t.name;
		return { ...t, name, tags: [...new Set([name, ...t.tags, t.name])] };
	});
	for (const field of ['auto', 'zoom', 'thresholds', 'ancestors', 'relations']) Reflect.deleteProperty(result, field);
	return result;
}

// Include all reachable ancestors for counting. The viewport chooses which
// labels to draw, independently of the renderer's zoom factor.
export function topicIndex(config: ClusterConfig) {
	const tags = new Map<string, Set<string>>();
	const relations = new Map<string, Set<string>>();
	const byId = new Map(config.topics.map(t => [t.id, t]));
	const active = new Map<string, boolean>();
	function enabled(t: Topic): boolean {
		if (!active.has(t.id)) active.set(t.id, t.checked && (!t.parents.length ||
			t.parents.some(parent => enabled(byId.get(parent)!))));
		return active.get(t.id)!;
	}
	for (const t of config.topics) {
		for (const tag of [t.name, ...t.tags]) {
			const id = tagKey(tag);
			const labels = tags.get(id) ?? new Set<string>();
			if (enabled(t)) labels.add(t.name);
			tags.set(id, labels);
		}
		if (!enabled(t)) continue;
		for (const parent of t.parents) {
			const p = byId.get(parent)!;
			if (!enabled(p)) continue;
			const names = relations.get(t.name) ?? new Set<string>();
			names.add(p.name);
			relations.set(t.name, names);
		}
	}
	return { tags, relations };
}

export function resolveTopics(tags: string[], index: ReturnType<typeof topicIndex>) {
	const labels = new Set<string>();
	for (const tag of tags) {
		const names = index.tags.get(tagKey(tag));
		if (names) names.forEach(name => labels.add(name));
		else if (tagKey(tag)) labels.add(tag.replace(/^#/, ''));
	}
	for (const label of labels) index.relations.get(label)?.forEach(p => labels.add(p));
	return [...labels];
}

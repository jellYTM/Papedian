import { checkedConfig, defaultClusters, tagKey, Topic, uid } from './topics';

export function tagText(topics: Topic[]) {
	const children = new Map<string, Topic[]>();
	for (const t of topics) for (const parent of t.parents.length ? t.parents : ['']) {
		const branch = children.get(parent) ?? [];
		branch.push(t);
		children.set(parent, branch);
	}
	const lines: string[] = [];
	const expanded = new Set<string>();
	function walk(parent: string, indent: string) {
		for (const t of children.get(parent) ?? []) {
			lines.push(indent + t.name);
			if (expanded.has(t.id)) continue;
			expanded.add(t.id);
			walk(t.id, indent + '  ');
		}
	}
	walk('', '');
	return lines.join('\n');
}

export function parseTagText(text: string, original: Topic[]) {
	const known = new Map(original.map(t => [tagKey(t.name), t]));
	const aliases = new Map(original.flatMap(t => t.tags.map(tag => [tagKey(tag), t] as const)));
	const result = new Map<string, Topic>();
	const stack: string[] = [];
	for (const [i, raw] of text.split(/\r?\n/).entries()) {
		if (!raw.trim()) continue;
		const line = raw.replace(/\t/g, '  ');
		const depth = (line.length - line.trimStart().length) / 2;
		const name = line.trim().replace(/^#/, '').trim();
		if (!name || !Number.isInteger(depth) || depth > stack.length) throw new Error((i + 1) + ' 行目の名前と字下げを確認してください。');
		const key = tagKey(name);
		const old = known.get(key) ?? aliases.get(key);
		const id = old ? 'saved:' + old.id : 'new:' + key;
		const parent = stack[depth - 1];
		const prior = result.get(id);
		if (prior && (!parent || !prior.parents.length || prior.parents.includes(parent))) {
			throw new Error((i + 1) + ' 行目のタグが重複しています。複数の親がある場合は各親の下に書いてください。');
		}
		const topic = prior ?? (old ? { ...old, parents: [] as string[] } :
			{ id: uid(), name, tags: [name], checked: true, parents: [] as string[] });
		if (parent) topic.parents.push(parent);
		result.set(id, topic);
		stack.length = depth;
		stack.push(topic.id);
	}
	return checkedConfig({ ...defaultClusters(), topics: [...result.values()] }).topics;
}

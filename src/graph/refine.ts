interface Group<T> { name: string; nodes: T[]; count: number }
type Parents = Map<string, Set<string>>;

// Each child is already counted in all its parents. Start with the top roots,
// then split only when the selected children can represent the entire branch.
export function refine<T>(ranked: Group<T>[], candidates: Group<T>[], parents: Parents,
	minimum: number, limit: number, visible: (node: T) => boolean,
	before: (a: Group<T>, b: Group<T>) => boolean) {
	const children = new Map<string, Group<T>[]>();
	for (const group of candidates) {
		if (group.count < minimum) continue;
		for (const parent of parents.get(group.name) ?? []) {
			const list = children.get(parent) ?? [];
			list.push(group);
			children.set(parent, list);
		}
	}
	const compare = (a: Group<T>, b: Group<T>) => a === b ? 0 : before(a, b) ? -1 : 1;
	function ancestorsOf(groups: Group<T>[]) {
		const names = new Set<string>();
		for (const g of groups) for (const name of parents.get(g.name) ?? []) names.add(name);
		for (const name of names) for (const parent of parents.get(name) ?? []) names.add(parent);
		return names;
	}
	const blocked = new Set<string>();
	while (true) {
		const root = ranked.find(g => children.has(g.name) && !blocked.has(g.name));
		if (!root) break;
		blocked.add(root.name);
		const options = children.get(root.name)!;
		const same = options.find(g => g.count === root.count);
		const next = same ? [same] : options;
		if (next.length > limit) continue;
		if (!same) {
			const covered = new Set<T>();
			for (const g of next) for (const node of g.nodes) if (visible(node)) covered.add(node);
			if (covered.size !== root.count) continue;
		}
		// A tag can have more than one parent. Remove equivalent parents and
		// refuse a split if another selected ancestor would still be visible.
		const ancestors = ancestorsOf(next);
		const trial = [...new Set([...ranked.filter(g => g !== root &&
			!(same && ancestors.has(g.name) && g.count === same.count)), ...next])].sort(compare).slice(0, limit);
		if (trial.some(g => ancestors.has(g.name)) || next.some(g => !trial.includes(g))) continue;
		// Two roots can collapse onto the same child, freeing a slot for a
		// previously excluded independent tag or author.
		if (trial.length < ranked.length) {
			const excluded = ancestorsOf(trial);
			for (const candidate of candidates) {
				if (candidate.count < minimum || parents.has(candidate.name) ||
					excluded.has(candidate.name) || trial.includes(candidate)) continue;
				if (trial.length === limit && !before(candidate, trial[limit - 1]!)) continue;
				trial.push(candidate);
				trial.sort(compare);
				if (trial.length > limit) trial.pop();
			}
		}
		ranked = trial;
	}
	return ranked;
}

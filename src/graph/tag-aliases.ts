import { checkedConfig, defaultClusters, tagKey, Topic } from './topics';

// Merge whole synonym sets, preserving shared parents and children. Validate
// the result before replacing the draft, particularly for ancestor merges.
export function mergeAliases(topics: Topic[], edited: Topic) {
	const names = new Map<string, string>();
	for (const tag of [edited.name, ...edited.tags]) names.set(tagKey(tag), tag);
	const removed = new Set<string>();
	const parents = new Set(edited.parents);
	for (const t of topics) {
		if (t.id === edited.id || ![t.name, ...t.tags].some(tag => names.has(tagKey(tag)))) continue;
		removed.add(t.id);
		for (const tag of [t.name, ...t.tags]) names.set(tagKey(tag), tag);
		for (const id of t.parents) parents.add(id);
	}
	const next = topics.filter(t => !removed.has(t.id));
	const index = next.findIndex(t => t.id === edited.id);
	next[index === -1 ? next.length : index] = { ...edited, tags: [...names.values()], parents: [...parents] };
	const merged = next.map(t => ({ ...t, parents: [...new Set(t.parents.map(id => removed.has(id) ? edited.id : id))] }));
	return checkedConfig({ ...defaultClusters(), topics: merged }).topics;
}

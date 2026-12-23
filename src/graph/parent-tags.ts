import { PagedList } from '../paged-list';
import { tagKey, Topic, uid } from './topics';

export function parentOptions(topics: Topic[], tags: { tag: string }[], child?: string) {
	const known = new Set(topics.flatMap(t => [t.name, ...t.tags].map(tagKey)));
	const children = new Map<string, string[]>();
	for (const t of topics) {
		for (const id of t.parents) {
			if (!children.has(id)) children.set(id, []);
			children.get(id)!.push(t.id);
		}
	}
	const excluded = new Set<string>();
	const pending = child ? [child] : [];
	while (pending.length) {
		const id = pending.pop()!;
		if (excluded.has(id)) continue;
		excluded.add(id);
		pending.push(...children.get(id) ?? []);
	}
	const options = topics.filter(t => !excluded.has(t.id));
	for (const { tag } of tags) {
		if (known.has(tagKey(tag))) continue;
		known.add(tagKey(tag));
		options.push({ id: uid(), name: tag, tags: [tag], parents: [], checked: true });
	}
	return options;
}

// Keep unselected vault tags out of the saved hierarchy.
export function includeParents(topics: Topic[], options: Topic[], ids: string[]) {
	const missing = new Set(ids);
	for (const t of topics) missing.delete(t.id);
	return [...topics, ...options.filter(t => missing.has(t.id))];
}

export function parentPicker(el: HTMLElement, options: Topic[], ids: string[], multiple: boolean, change?: () => void) {
	const details = el.createEl('details');
	const summary = details.createEl('summary');
	const names = new Map(options.map(t => [t.id, t.name]));
	const update = () => {
		summary.setText((multiple ? '親タグ（複数選択可）　' : '親タグ　') +
			(ids.length ? ids.map(id => names.get(id)).join('、') : '最上位'));
	};
	update();
	const input = details.createEl('input', { type: 'search', cls: 'papedian-command-search',
		attr: { placeholder: '親タグ・別名を検索' } });
	const list = new PagedList(details.createDiv({ cls: 'papedian-topic-picker' }), 10, (root, t: Topic) => {
		const row = root.createEl('label');
		const box = row.createEl('input', { type: 'checkbox' });
		box.checked = ids.includes(t.id);
		row.createSpan({ text: [t.name, ...t.tags.filter(v => tagKey(v) !== tagKey(t.name))].join(' · ') });
		box.onchange = () => {
			if (!box.checked) ids.splice(ids.indexOf(t.id), 1);
			else if (multiple) ids.push(t.id);
			else ids.splice(0, ids.length, t.id);
			update();
			if (!multiple) {
				details.open = false;
				input.value = '';
				filter();
			}
			change?.();
		};
	});
	const filter = () => {
		const q = tagKey(input.value);
		list.set(options.filter(t => [t.name, ...t.tags].some(v => tagKey(v).includes(q)))
			.sort((a, b) => Number(ids.includes(b.id)) - Number(ids.includes(a.id))));
	};
	input.oninput = filter;
	filter();
}

import { App, getAllTags, Notice, Setting } from 'obsidian';
import { PagedList } from '../paged-list';
import { checkedConfig, defaultClusters, tagKey as key, Topic, uid } from './topics';
import { includeParents, parentOptions, parentPicker } from './parent-tags';
import { countsForClusters } from './cluster-source';

export function vaultTags(app: App) {
	const tags = new Map<string, { tag: string; count: number }>();
	for (const file of app.vault.getMarkdownFiles()) {
		const cache = app.metadataCache.getFileCache(file);
		if (!cache) continue;
		const paper = countsForClusters(file);
		const seen = new Set<string>();
		for (const raw of getAllTags(cache) ?? []) {
			const id = key(raw);
			if (!id || seen.has(id)) continue;
			seen.add(id);
			const item = tags.get(id) ?? { tag: raw.replace(/^#/, ''), count: 0 };
			if (paper) item.count++;
			tags.set(id, item);
		}
	}
	return [...tags.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'ja'));
}

export function addTagTopics(existing: Topic[], selected: Iterable<string>, parent: string) {
	const topics = existing.slice();
	const used = new Map<string, number>();
	existing.forEach((t, i) => t.tags.forEach(tag => used.set(key(tag), i)));
	const names = new Map(topics.map((t, i) => [key(t.name), i]));
	for (const tag of selected) {
		const owner = used.get(key(tag));
		const name = tag.trim().replace(/^#/, '');
		const i = owner ?? names.get(key(name));
		used.set(key(tag), i ?? topics.length);
		if (i !== undefined) {
			const topic = topics[i]!;
			topics[i] = {
				...topic,
				tags: owner === undefined ? [...topic.tags, tag] : topic.tags,
				parents: withParent(topic, parent),
			};
		} else {
			names.set(key(name), topics.length);
			topics.push({ id: uid(), name, tags: [tag], parents: parent ? [parent] : [], checked: true });
		}
	}
	return checkedConfig({ ...defaultClusters(), topics }).topics;
}

function withParent(topic: Topic, parent: string) {
	return parent && !topic.parents.includes(parent) ? [...topic.parents, parent] : topic.parents;
}

export function hierarchyChoices(tags: ReturnType<typeof vaultTags>, topics: Topic[], parent: string) {
	const byId = new Map(topics.map(t => [t.id, t]));
	const blocked = new Set<string>();
	const pending = [parent];
	while (pending.length) {
		const id = pending.pop()!;
		if (!id || blocked.has(id)) continue;
		blocked.add(id);
		pending.push(...byId.get(id)?.parents ?? []);
	}
	const known = new Set(topics.flatMap(t => [t.name, ...t.tags].map(key)));
	const choices: { tag: string; text: string; topic?: Topic }[] = [];
	for (const topic of topics) {
		if (blocked.has(topic.id) || topic.parents.includes(parent)) continue;
		const aliases = topic.tags.filter(t => key(t) !== key(topic.name)).map(t => '#' + t);
		choices.push({ topic, tag: topic.name, text: [topic.name, ...aliases].join(' · ') });
	}
	for (const { tag, count } of tags) {
		if (!known.has(key(tag))) choices.push({ tag, text: '#' + tag + ' · ' + count + '件' });
	}
	return choices;
}

export function pickTagTopics(el: HTMLElement, tags: ReturnType<typeof vaultTags>, topics: Topic[],
	done: (result?: Topic[]) => void, create: (parent?: Topic) => void, initialParent = '') {
	el.empty();
	let parent = initialParent;
	const selected = new Set<string>();
	const existing = new Set<string>();
	const options = parentOptions(topics, tags);
	const ids = parent ? [parent] : [];
	const withParents = () => includeParents(topics, options, ids);
	if (options.length) parentPicker(el, options, ids, false, () => {
		parent = ids[0] ?? '';
		existing.clear();
		const chosen = options.find(t => t.id === parent);
		if (chosen) selected.delete(chosen.name);
		refresh();
	});
	new Setting(el).setName('まだ使っていないタグを先に作る')
		.addButton(b => b.setButtonText('新規作成').onClick(() => create(options.find(t => t.id === parent))));
	el.createEl('p', { text: '既存のタグを選びます。別の親がある場合は両方に残ります。同じ意味のタグは追加後に「編集」でまとめられます。' });
	const input = el.createEl('input', { type: 'search', cls: 'papedian-command-search', attr: { placeholder: 'タグ・別名を検索' } });
	const container = el.createDiv();
	const buttons = el.createDiv();
	buttons.addClass('papedian-pagination');
	buttons.createEl('button', { text: '戻る' }).onclick = () => done();
	const add = buttons.createEl('button', { cls: 'mod-cta' });
	const update = () => {
		const count = selected.size + existing.size;
		add.disabled = !count;
		add.setText('選択したタグを追加（' + count + '件）');
	};
	add.onclick = () => {
		try {
			const next = withParents().map(t => existing.has(t.id) ? { ...t, parents: withParent(t, parent) } : t);
			done(addTagTopics(next, selected, parent));
		} catch (error) { new Notice(String(error)); }
	};
	let choices = hierarchyChoices(tags, withParents(), parent);
	const list = new PagedList(container, 12, (root, item: typeof choices[number]) => {
		const row = root.createEl('label', { cls: 'papedian-topic-row' });
		const box = row.createEl('input', { type: 'checkbox' });
		row.createSpan({ text: item.text });
		if (item.topic) {
			const id = item.topic.id;
			box.disabled = !parent;
			box.checked = !parent || existing.has(id);
			if (!parent) row.createSpan({ text: '登録済み' });
			box.onchange = () => {
				if (box.checked) existing.add(id);
				else existing.delete(id);
				update();
			};
			return;
		}
		const tag = item.tag;
		box.checked = selected.has(tag);
		box.onchange = () => {
			if (box.checked) selected.add(tag);
			else selected.delete(tag);
			update();
		};
	});
	const filter = () => list.set(choices.filter(t => key(t.text).includes(key(input.value))));
	const refresh = () => {
		choices = hierarchyChoices(tags, withParents(), parent);
		filter();
		update();
	};
	input.oninput = filter;
	filter();
	update();
	input.focus();
}

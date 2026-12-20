import { App, getAllTags, Setting } from 'obsidian';
import { PagedList } from '../paged-list';
import { tagKey as key, Topic, uid } from './topics';
import { countsForClusters } from './cluster-source';

const label = (tag: string) => tag.replace(/^#/, '').replace(/^(cluster|クラスタ)\/(.+)$/i, '$2');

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

export function addTagTopics(existing: Topic[], selected: Iterable<string>, parent: string,
	displayNames = new Map<string, string>()) {
	const topics = existing.slice();
	const used = new Set(existing.flatMap(t => t.tags.map(key)));
	const names = new Map(topics.map((t, i) => [key(t.name), i]));
	for (const tag of selected) {
		if (used.has(key(tag))) continue;
		used.add(key(tag));
		const name = displayNames.get(tag)?.trim().replace(/^#/, '').trim() || label(tag);
		const i = names.get(key(name));
		if (i !== undefined) {
			const topic = topics[i]!;
			topics[i] = { ...topic, tags: [...topic.tags, tag] };
		} else {
			names.set(key(name), topics.length);
			topics.push({ id: uid(), name, tags: [tag], parents: parent ? [parent] : [], checked: true });
		}
	}
	return topics;
}

export function pickTagTopics(el: HTMLElement, tags: ReturnType<typeof vaultTags>, topics: Topic[],
	done: (result?: Topic[]) => void) {
	el.empty();
	let parent = '';
	const used = new Set(topics.flatMap(t => t.tags.map(key)));
	const names = new Map(topics.map(t => [key(t.name), t.name]));
	const displayNames = new Map<string, string>();
	const selected = new Set<string>();
	if (topics.length) new Setting(el).setName('新しい分類の親').addDropdown(d => {
		d.addOption('', '最上位');
		for (const topic of topics) d.addOption(topic.id, topic.name);
		d.onChange(value => { parent = value; });
	});
	el.createEl('p', { text: 'タグを選ぶと表示名を変更できます。同じ表示名のタグは1つの分類にまとめます。件数はメタノートでの使用数です。' });
	const input = el.createEl('input', { type: 'search', cls: 'papedian-command-search', attr: { placeholder: '保管庫のタグを検索' } });
	const container = el.createDiv();
	const buttons = el.createDiv();
	buttons.addClass('papedian-pagination');
	buttons.createEl('button', { text: '戻る' }).onclick = () => done();
	const add = buttons.createEl('button', { cls: 'mod-cta' });
	const update = () => {
		add.disabled = !selected.size;
		add.setText('選択したタグを追加（' + selected.size + '件）');
	};
	add.onclick = () => done(addTagTopics(topics, selected, parent, displayNames));
	const list = new PagedList(container, 12, (root, item: typeof tags[number]) => {
		const row = root.createEl('label', { cls: 'papedian-topic-row' });
		const box = row.createEl('input', { type: 'checkbox' });
		const tag = item.tag;
		const automatic = names.has(key(tag));
		box.disabled = used.has(key(tag)) || automatic;
		box.checked = box.disabled || selected.has(tag);
		const status = automatic ? '同名で自動認識' : box.disabled ? '登録済み' : '';
		row.createSpan({ text: '#' + tag + ' · ' + item.count + '件 ' + status });
		if (box.disabled) return;
		const editor = root.createEl('label', { cls: 'papedian-topic-row' });
		editor.createSpan({ text: '表示名' });
		const field = editor.createEl('input', { type: 'text', attr: { 'aria-label': '#' + tag + ' の表示名' } });
		field.value = displayNames.get(tag) ?? names.get(key(label(tag))) ?? label(tag);
		field.placeholder = label(tag);
		field.oninput = () => { displayNames.set(tag, field.value); };
		editor.toggle(box.checked);
		box.onchange = () => {
			if (box.checked) selected.add(tag);
			else selected.delete(tag);
			editor.toggle(box.checked);
			update();
		};
	});
	input.oninput = () => list.set(tags.filter(t => key(t.tag).includes(key(input.value.trim()))));
	list.set(tags);
	update();
	input.focus();
}

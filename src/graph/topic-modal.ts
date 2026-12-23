import { mergeAliases } from './tag-aliases';
import { WorkForm } from '../work-form';
import { Notice, Setting } from 'obsidian';
import type Papedian from '../main';
import { checkedConfig, ClusterConfig, tagKey, Topic, uid } from './topics';
import { includeParents, parentOptions, parentPicker } from './parent-tags';
import { parseTagText, tagText } from './tag-text';
import { sourceControls } from './source-controls';
import { pickTagTopics, vaultTags } from './tag-picker';

const split = (s: string) => [...new Set(s.split(/[、,\s]+/).map(v => v.replace(/^#/, '')).filter(Boolean))];

export class TopicModal extends WorkForm {
	private draft: ClusterConfig;
	private enabled: boolean;
	private collapsed = new Set<string>();
	private drag?: string;
	private tags?: ReturnType<typeof vaultTags>;
	private closed = false;

	constructor(private plugin: Papedian) {
		super(plugin.app);
		this.draft = structuredClone(plugin.clusters);
		this.enabled = plugin.settings.showClusters ?? true;
	}

	onOpen() { this.render(); }
	onClose() { this.closed = true; this.contentEl?.empty(); }

	private render() {
		this.titleEl.setText('クラスター表示の設定');
		const el = this.contentEl;
		el.empty();
		const c = this.draft;
		const toggle = (name: string, value: boolean, change: (on: boolean) => void) =>
			new Setting(el).setName(name).addToggle(t => t.setValue(value).onChange(change));
		toggle('グラフにクラスタ名を表示', this.enabled, on => { this.enabled = on; });
		sourceControls(el, c, () => this.render());
		const usesTopics = c.source !== 'author';
		if (usesTopics) this.renderTopics(el, c);
		new Setting(el).setName('論文への所属線').addDropdown(d => d.addOptions({
			off: '非表示', hover: 'マウスを重ねたとき・タップ時', always: '常に表示',
		}).setValue(c.lines).onChange(v => { c.lines = v as ClusterConfig['lines']; }));
		toggle('ラベルを滑らかに表示', c.fade, on => { c.fade = on; });
		new Setting(el)
			.addButton(b => b.setButtonText('共有の最新版を開く').onClick(async () => {
				try {
					const latest = await this.plugin.graphFiles?.loadClusters();
					if (!latest) { new Notice('共有されたタグの階層がありません。'); return; }
					this.draft = latest;
					if (!this.closed) this.render();
				} catch (error) { new Notice(String(error)); }
			}));
		new Setting(el).addButton(b => b.setButtonText('グラフに反映').setCta().onClick(async () => {
			b.setDisabled(true);
			try {
				const config = checkedConfig(structuredClone(c));
				if (!this.plugin.graphFiles) throw new Error('グラフ設定の保存先を確認してください。');
				await this.plugin.graphFiles.saveClusters(config);
				if (this.closed) return;
				this.plugin.clusters = config;
				delete this.plugin.settings.clusterOverride;
				this.plugin.settings.showClusters = this.enabled;
				this.plugin.refreshClusters?.();
				await this.plugin.saveSettings();
				this.close();
			} catch (error) { b.setDisabled(false); new Notice(String(error)); }
		}));
	}

	private renderTopics(el: HTMLElement, c: ClusterConfig) {
		el.createEl('p', { text: 'チェックした枝から画面内の論文数に応じてタグを選びます。親と子孫は同時に表示しません。' });
		const pick = (parent = '') => {
			this.titleEl.setText(parent ? '子タグを追加' : 'タグを追加');
			pickTagTopics(el, this.tags ??= vaultTags(this.app), c.topics, result => {
				if (result) {
					c.topics = result;
					this.collapsed.clear();
					new Notice('一覧に追加しました。「グラフに反映」で保存してください。');
				}
				this.render();
			}, tag => this.edit(undefined, tag), parent);
		};
		new Setting(el).setName('タグの階層').setDesc('「子を追加」で既存タグも選べます。ドラッグで親を変更できます。')
			.addButton(b => b.setButtonText('テキストで編集').onClick(() => {
				el.empty();
				this.titleEl.setText('タグの階層を編集');
				el.createEl('p', { text: '1行に1タグ。半角スペース2個で1階層下げます。複数の親を持つタグはそれぞれの下に書きます。消した行は階層から外れます。同じ意味のタグは一覧の「編集」で指定します。' });
				const area = el.createEl('textarea', { cls: 'papedian-tag-text', attr: { rows: '15', placeholder: '行動\n  睡眠\n  遊泳', 'aria-label': 'タグの階層' } });
				area.value = tagText(c.topics);
				new Setting(el).addButton(btn => btn.setButtonText('キャンセル').onClick(() => this.render()))
					.addButton(btn => btn.setButtonText('一覧で確認').setCta().onClick(() => {
						try {
							c.topics = parseTagText(area.value, c.topics);
							this.collapsed.clear();
							this.render();
						} catch (error) { new Notice(String(error)); }
					}));
			}))
			.addButton(b => b.setButtonText('タグを追加').setCta().onClick(() => pick()));
		const tree = el.createDiv({ cls: 'papedian-topic-tree' });
		const seen = new Set<string>();
		const walk = (parent: string, root: HTMLElement) => {
			for (const t of c.topics.filter(t => parent ? t.parents.includes(parent) : !t.parents.length)) {
				const duplicate = seen.has(t.id);
				seen.add(t.id);
				const row = root.createDiv({ cls: 'papedian-topic-row' });
				row.draggable = true;
				row.ondragstart = () => { this.drag = t.id; };
				row.ondragend = () => { this.drag = undefined; };
				row.ondragover = event => event.preventDefault();
				row.ondrop = event => {
					event.preventDefault();
					const child = c.topics.find(v => v.id === this.drag);
					if (child) this.replace({ ...child, parents: [t.id] });
					this.drag = undefined;
				};
				if (!duplicate && c.topics.some(child => child.parents.includes(t.id))) {
					row.createEl('button', { text: this.collapsed.has(t.id) ? '▸' : '▾', attr: { 'aria-label': '展開・折りたたみ' } }).onclick = () => {
						if (this.collapsed.has(t.id)) this.collapsed.delete(t.id);
						else this.collapsed.add(t.id);
						this.render();
					};
				}
				const label = row.createEl('label');
				const box = label.createEl('input', { type: 'checkbox' });
				box.checked = t.checked;
				box.onchange = () => { t.checked = box.checked; this.render(); };
				label.createSpan({ text: t.name + (t.parents.length > 1 ? ' ↗' : '') });
				row.createEl('button', { text: '編集' }).onclick = () => this.edit(t);
				row.createEl('button', { text: '子を追加' }).onclick = () => pick(t.id);
				if (!duplicate && !this.collapsed.has(t.id) && c.topics.some(child => child.parents.includes(t.id))) {
					walk(t.id, root.createDiv({ cls: 'papedian-topic-branch' }));
				}
			}
		};
		walk('', tree);
	}

	private replace(topic: Topic, options: Topic[] = []) {
		const topics = includeParents(this.draft.topics, options, topic.parents);
		const i = topics.findIndex(t => t.id === topic.id);
		topics[i < 0 ? topics.length : i] = topic;
		try {
			checkedConfig({ ...this.draft, topics });
			this.draft.topics = topics;
			this.render();
		} catch (error) { new Notice(String(error)); }
	}

	private edit(original?: Topic, parent?: Topic) {
		const t = original ? structuredClone(original) : { id: uid(), name: '', parents: parent ? [parent.id] : [], tags: [] as string[], checked: true };
		const el = this.contentEl;
		el.empty();
		this.titleEl.setText(original ? 'タグを編集' : 'タグを先に作成');
		if (original) el.createEl('h3', { text: '#' + original.name });
		else new Setting(el).setName('タグ名').setDesc('このタグをグラフに表示します。')
			.addText(input => input.setValue(t.name).onChange(v => {
				t.name = v.trim().replace(/^#/, '').trim();
				render();
			}));
		const vault = this.tags ??= vaultTags(this.app);
		const base = parent ? includeParents(this.draft.topics, [parent], [parent.id]) : this.draft.topics;
		const options = parentOptions(base, vault, t.id);
		parentPicker(el, options, t.parents, true);
		const option = (root: HTMLElement, name: string, values: string[], key: string) => {
			const label = root.createEl('label');
			const box = label.createEl('input', { type: 'checkbox' });
			box.checked = values.includes(key);
			box.onchange = () => {
				if (box.checked) values.push(key);
				else values.splice(values.indexOf(key), 1);
			};
			label.createSpan({ text: name });
		};
		const choices = [...new Set([...vault.map(t => t.tag), ...base.filter(v => v.id !== t.id).map(v => v.name)])];
		el.createEl('h4', { text: '同一に扱うタグ' });
		el.createEl('p', { text: '和名・英名・学名をまとめます。階層に登録済みの別タグを選ぶと、その親子関係も統合します。ノートのタグは変更しません。' });
		const search = el.createEl('input', { type: 'search', attr: { placeholder: '既存のタグを検索' } });
		const tags = el.createDiv({ cls: 'papedian-topic-picker' });
		const render = () => {
			tags.empty();
			const q = search.value.replace(/^#/, '').toLowerCase();
			const matches = [...new Set([...t.tags, ...choices])].filter(tag => tagKey(tag) !== tagKey(t.name) && tag.toLowerCase().includes(q));
			for (const tag of matches.slice(0, 80)) option(tags, '#' + tag, t.tags, tag);
			if (matches.length > 80) tags.createEl('p', { text: '先頭80件を表示しています。検索で絞り込めます。' });
		};
		search.oninput = render;
		render();
		let extra = '';
		new Setting(el).setName('同一に扱うタグを手入力').setDesc('カンマで区切って入力します。例　ミズクラゲ, moon_jellyfish')
			.addText(input => input.setPlaceholder('睡眠, sleep').onChange(v => { extra = v; }));
		const actions = new Setting(el).addButton(b => b.setButtonText('戻る').onClick(() => this.render()));
		if (original) actions.addButton(b => b.setButtonText('削除').setWarning().onClick(() => {
			this.draft.topics = this.draft.topics.filter(x => x.id !== t.id);
			for (const child of this.draft.topics) child.parents = child.parents.filter(id => id !== t.id);
			this.render();
		}));
		actions.addButton(b => b.setButtonText('一覧に戻って確認').setCta().onClick(() => {
			const tagsToSave = [...new Set([t.name, ...t.tags, ...split(extra)])];
			const keys = new Set([t.name, ...tagsToSave].map(tagKey));
			if (options.some(p => t.parents.includes(p.id) && [p.name, ...p.tags].some(v => keys.has(tagKey(v))))) {
				new Notice('同じタグを親と子の両方には指定できません。');
				return;
			}
			if (this.draft.topics.some(other => other.id !== t.id &&
				[other.name, ...other.tags].some(v => tagKey(v) === tagKey(t.name)) && tagKey(original?.name ?? '') !== tagKey(t.name))) {
				new Notice('このタグはすでに階層にあります。一覧から編集してください。');
				return;
			}
			try {
				const withParents = includeParents(this.draft.topics, options, t.parents);
				this.draft.topics = mergeAliases(withParents, { ...t, tags: tagsToSave });
				this.render();
			} catch (error) { new Notice(String(error)); }
		}));
	}
}

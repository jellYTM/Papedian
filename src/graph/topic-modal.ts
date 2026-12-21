import { Modal, Notice, Setting } from 'obsidian';
import type Papedian from '../main';
import { checkedConfig, ClusterConfig, defaultClusters, tagKey, Topic, uid } from './topics';
import { parseTagText, tagText } from './tag-text';
import { sourceControls } from './source-controls';
import { pickTagTopics, vaultTags } from './tag-picker';

const split = (s: string) => [...new Set(s.split(/[、,\s]+/).map(v => v.replace(/^#/, '')).filter(Boolean))];

export class TopicModal extends Modal {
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
	onClose() { this.closed = true; this.contentEl.empty(); }

	private render() {
		this.titleEl.setText('クラスタ管理');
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
		if (usesTopics) {
			toggle('親クラスタ名も表示', c.ancestors, on => { c.ancestors = on; });
			toggle('表示中の親子を線で結ぶ', c.relations, on => { c.relations = on; });
		}
		toggle('ラベルを滑らかに表示', c.fade, on => { c.fade = on; });
		new Setting(el)
			.addButton(b => b.setButtonText('共有の最新版を開く').onClick(async () => {
				try {
					const latest = await this.plugin.graphFiles?.loadClusters();
					if (!latest) { new Notice('共有された分類がありません。'); return; }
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
		new Setting(el).setName('ズーム倍率で階層を切り替える')
			.addToggle(t => t.setValue(c.auto).onChange(on => { c.auto = on; this.render(); }));
		if (c.auto) new Setting(el).setName('次の階層を表示する倍率').setDesc('小さい順にカンマで区切ります。')
			.addText(t => t.setValue(c.thresholds.join(', ')).onChange(v => { c.thresholds = v.split(/[,、]/).map(Number); }));
		el.createEl('p', { text: c.auto ? '表示する枝にチェック。親を外すとその枝全体が非表示になります。'
			: '表示する名前にチェック。親を選ぶと子孫の論文もまとめます。' });
		new Setting(el).setName('既存のタグから分類を作る')
			.addButton(b => b.setButtonText('タグから追加').setCta().onClick(() => {
				this.titleEl.setText('既存のタグから分類を作る');
				pickTagTopics(el, this.tags ??= vaultTags(this.app), c.topics, result => {
					if (result) {
						c.topics = result;
						this.collapsed.clear();
						new Notice('一覧に追加しました。「グラフに反映」で保存してください。');
					}
					this.render();
				});
			}));
		new Setting(el).setName('分類とタグ').setDesc('複数の親は編集で指定。ドラッグで親を変更できます。')
			.addButton(b => b.setButtonText('テキストで編集').onClick(() => {
				el.empty();
				this.titleEl.setText('タグの階層を編集');
				el.createEl('p', { text: '1行に1タグ。半角スペース2個で1階層下げます。複数の親を持つタグはそれぞれの下に書きます。消した行は階層から外れます。表示名の変更には一覧の「編集」を使ってください。' });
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
			.addButton(b => b.setButtonText('追加').onClick(() => this.edit()));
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
				row.createEl('button', { text: '子を追加' }).onclick = () => this.edit(undefined, t.id);
				if (!duplicate && !this.collapsed.has(t.id) && c.topics.some(child => child.parents.includes(t.id))) {
					walk(t.id, root.createDiv({ cls: 'papedian-topic-branch' }));
				}
			}
		};
		walk('', tree);
	}

	private replace(topic: Topic) {
		const topics = [...this.draft.topics];
		const i = topics.findIndex(t => t.id === topic.id);
		topics[i < 0 ? topics.length : i] = topic;
		try {
			checkedConfig({ ...this.draft, thresholds: defaultClusters().thresholds, topics });
			this.draft.topics = topics;
			this.render();
		} catch (error) { new Notice(String(error)); }
	}

	private edit(original?: Topic, parent?: string) {
		const t = original ? structuredClone(original) : { id: uid(), name: '', parents: parent ? [parent] : [], tags: [] as string[], checked: true };
		const el = this.contentEl;
		el.empty();
		this.titleEl.setText(original ? 'クラスタを編集' : 'クラスタを追加');
		new Setting(el).setName('表示名').setDesc('同名のタグは大文字・小文字を区別せず自動で認識します。')
			.addText(input => input.setValue(t.name).onChange(v => {
				t.name = v.trim().replace(/^#/, '').trim();
				render();
			}));
		el.createEl('h4', { text: '親クラスタ（複数選択可）' });
		const parents = el.createDiv({ cls: 'papedian-topic-picker' });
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
		for (const p of this.draft.topics) if (p.id !== t.id) option(parents, p.name, t.parents, p.id);
		const choices = (this.tags ??= vaultTags(this.app)).map(t => t.tag);
		el.createEl('h4', { text: 'この分類に含めるタグ' });
		const automatic = el.createEl('p');
		const search = el.createEl('input', { type: 'search', attr: { placeholder: '既存のタグを検索' } });
		const tags = el.createDiv({ cls: 'papedian-topic-picker' });
		const render = () => {
			tags.empty();
			automatic.setText(t.name ? '#' + t.name + '（同名で自動認識）' : '表示名を入力すると、同名のタグも認識します。');
			const q = search.value.replace(/^#/, '').toLowerCase();
			const matches = [...new Set([...t.tags, ...choices])].filter(tag => tagKey(tag) !== tagKey(t.name) && tag.toLowerCase().includes(q));
			for (const tag of matches.slice(0, 80)) option(tags, '#' + tag, t.tags, tag);
			if (matches.length > 80) tags.createEl('p', { text: '先頭80件を表示しています。検索で絞り込めます。' });
		};
		search.oninput = render;
		render();
		let extra = '';
		new Setting(el).setName('タグを手入力').setDesc('カンマ区切り。親だけの分類は空欄で作れます。')
			.addText(input => input.setPlaceholder('睡眠, sleep').onChange(v => { extra = v; }));
		const actions = new Setting(el).addButton(b => b.setButtonText('戻る').onClick(() => this.render()));
		if (original) actions.addButton(b => b.setButtonText('削除').setWarning().onClick(() => {
			this.draft.topics = this.draft.topics.filter(x => x.id !== t.id);
			for (const child of this.draft.topics) child.parents = child.parents.filter(id => id !== t.id);
			this.render();
		}));
		actions.addButton(b => b.setButtonText('一覧に戻って確認').setCta().onClick(() => {
			t.tags = [...new Set([...t.tags, ...split(extra)])];
			this.replace(t);
		}));
	}
}

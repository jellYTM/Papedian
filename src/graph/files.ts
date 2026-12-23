import { Notice, Vault } from 'obsidian';
import type { GraphSnapshot } from './history';
import type { PapedianSettings } from '../settings';
import { parsePreset } from './options';
import { basePreset } from './base';
import { checkedConfig, ClusterConfig, uid } from './topics';

type Folder = 'clusters' | 'presets' | 'history' | 'shared';
const valid = /^\d{13}-[a-f0-9]{32}\.json$/;

function parseSnapshot(raw: string): GraphSnapshot {
	const data = JSON.parse(raw) as GraphSnapshot;
	const preset = parsePreset(raw);
	if (!Number.isSafeInteger(data.time) || (data.name !== undefined && typeof data.name !== 'string') ||
		(data.range !== undefined && (!Number.isInteger(data.range.from) || !Number.isInteger(data.range.to))) ||
		(data.showClusters !== undefined && typeof data.showClusters !== 'boolean')) throw new Error('保存設定の形式が不正です。');
	return { ...preset, time: data.time, name: data.name, range: data.range, showClusters: data.showClusters,
		clusters: data.clusters === undefined ? undefined : checkedConfig(data.clusters) };
}

// Only generated IDs enter paths. User-supplied names live inside JSON.
export class GraphFiles {
	private root: string;
	private queue = Promise.resolve();
	private paths = new WeakMap<GraphSnapshot, string>();
	private revision?: string;

	constructor(private vault: Vault) {
		this.root = vault.configDir + '/papedian-graph';
	}

	private async list(folder: Folder) {
		const dir = this.root + '/' + folder;
		const fs = this.vault.adapter;
		if (!await fs.exists(dir)) return [];
		const { files } = await fs.list(dir);
		return files.filter(p => p.startsWith(dir + '/') && valid.test(p.slice(dir.length + 1))).sort().reverse();
	}

	private append(folder: Folder, data: object, time: number, id = uid()) {
		const fs = this.vault.adapter;
		const dir = this.root + '/' + folder;
		const path = dir + '/' + String(time).padStart(13, '0') + '-' + id + '.json';
		const text = JSON.stringify({ ...data, version: 1 }, null, 2) + '\n';
		const task = this.queue.then(async () => {
			for (const target of [this.root, dir]) {
				if (!await fs.exists(target)) await fs.mkdir(target);
			}
			if (!await fs.exists(path)) await fs.write(path, text);
			if (await fs.read(path) !== text) throw new Error('保存結果を確認できません：' + path);
		});
		this.queue = task.catch(() => {});
		return task.then(() => path);
	}

	async save(folder: 'presets' | 'history' | 'shared', entry: GraphSnapshot, migrate = false) {
		let id: string | undefined;
		if (migrate) {
			parseSnapshot(JSON.stringify({ ...entry, version: 1 }));
			const bytes = new TextEncoder().encode(JSON.stringify(entry));
			const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
			id = Array.from(hash.slice(0, 16), n => n.toString(16).padStart(2, '0')).join('');
		}
		const path = await this.append(folder, entry, entry.time, id);
		this.paths.set(entry, path);
	}

	async remove(entry: GraphSnapshot) {
		const path = this.paths.get(entry);
		if (!path || !path.startsWith(this.root + '/presets/')) throw new Error('設定を開き直してください。');
		await this.vault.adapter.trashLocal(path);
	}

	async read(folder: 'presets' | 'history' | 'shared') {
		await this.queue;
		const items: GraphSnapshot[] = [];
		let errors = 0;
		for (const path of await this.list(folder)) {
			try {
				const entry = parseSnapshot(await this.vault.adapter.read(path));
				this.paths.set(entry, path);
				items.push(entry);
			} catch { errors++; }
			if (folder === 'history' && items.length >= 30 || folder === 'shared' && items.length) break;
		}
		if (errors) new Notice('読み取れないグラフ設定を除外しました：' + errors + ' 件');
		return items;
	}

	async loadClusters() {
		const [path] = await this.list('clusters');
		if (!path) { this.revision = undefined; return; }
		const data = JSON.parse(await this.vault.adapter.read(path)) as { version: number; clusters: unknown };
		if (data.version !== 1) throw new Error('未対応のクラスタ設定です。');
		const clusters = checkedConfig(data.clusters);
		this.revision = path;
		return clusters;
	}

	async saveClusters(config: ClusterConfig) {
		const [latest] = await this.list('clusters');
		if (latest !== this.revision) throw new Error('別の端末で分類が更新されました。再読み込みしてください。');
		this.revision = await this.append('clusters', { clusters: checkedConfig(config) }, Date.now());
	}

	async migrate(settings: PapedianSettings) {
		for (const entry of settings.graphHistory ?? []) await this.save('history', entry, true);
		for (const entry of settings.graphPresets ?? []) await this.save('presets', entry, true);
		if (!settings.basePresetInitialized) {
			const existing = await this.read('presets');
			if (!existing.some(entry => entry.name === basePreset.name)) {
				await this.save('presets', basePreset, true);
			}
			settings.basePresetInitialized = true;
		}
		const legacy = 'papedian-graph.json';
		const fs = this.vault.adapter;
		const stat = await fs.stat(legacy);
		if (stat?.type === 'file' && !(await this.list('shared')).length) {
			let preset;
			try { preset = parsePreset(await fs.read(legacy)); }
			catch { new Notice('旧 papedian-graph.json を読み取れません。ファイルは保持しています。'); return; }
			await this.save('shared', { ...preset, time: Math.floor(stat.mtime) }, true);
		}
	}
}

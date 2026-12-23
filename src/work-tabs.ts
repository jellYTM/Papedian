import { ItemView, Notice, Plugin, requireApiVersion, WorkspaceLeaf } from 'obsidian';
import type { WorkForm } from './work-form';

const type = 'papedian-work';
interface Job { key: string; title: string; form: WorkForm; leaf: WorkspaceLeaf }

class WorkView extends ItemView {
	constructor(leaf: WorkspaceLeaf, private job?: Job, private release?: () => void) { super(leaf); }
	getViewType() { return type; }
	getDisplayText() { return this.job?.title ?? 'Papedian'; }
	getIcon() { return 'notebook-tabs'; }

	protected onOpen() {
		const job = this.job;
		if (!job) {
			this.contentEl.setText('前回の作業は終了しました。コマンド一覧から開き直してください。');
			return Promise.resolve();
		}
		const root = this.contentEl.createDiv({ cls: 'papedian-work' });
		const form = job.form;
		form.titleEl = root.createEl('h2');
		root.createEl('p', { cls: 'papedian-work-hint', text: '別のタブで作業できます。このタブを閉じると未確定の入力は破棄され、残りの処理は中止されます。' });
		form.contentEl = root.createDiv();
		form.close = () => { if (this.job === job) this.leaf.detach(); };
		// Never block workspace navigation on a network request or a PDF scan.
		void Promise.resolve().then(() => {
			if (this.job === job) return form.onOpen();
		}).catch(error => { if (this.job === job) form.contentEl.setText(String(error)); });
		return Promise.resolve();
	}

	protected onClose() {
		this.release?.();
		this.job = undefined;
		this.contentEl.empty();
		return Promise.resolve();
	}
}

export class WorkTabs {
	private jobs = new Map<string, Job>();
	private active = true;
	constructor(private plugin: Plugin) {
		plugin.registerView(type, leaf => {
			const job = [...this.jobs.values()].find(entry => entry.leaf === leaf);
			return new WorkView(leaf, job, () => { if (job) this.release(job); });
		});
		plugin.register(() => {
			this.active = false;
			for (const job of this.jobs.values()) this.release(job);
		});
	}

	private release(job: Job) {
		if (this.jobs.get(job.key) !== job) return;
		this.jobs.delete(job.key);
		job.form.onClose();
	}

	async open(key: string, title: string, create: () => WorkForm) {
		if (!this.active) return;
		const workspace = this.plugin.app.workspace;
		let pending: Job | undefined;
		try {
			const existing = this.jobs.get(key);
			if (existing) {
				if (requireApiVersion('1.7.2')) await workspace.revealLeaf(existing.leaf);
				else workspace.setActiveLeaf(existing.leaf);
				return;
			}
			const form = create();
			const leaf = workspace.getLeaf('tab');
			pending = { key, title, form, leaf };
			this.jobs.set(key, pending);
			await leaf.setViewState({ type, active: true, pinned: true });
		} catch (error) {
			if (pending) { this.release(pending); pending.leaf.detach(); }
			new Notice('作業タブを開けませんでした。' + String(error));
		}
	}
}

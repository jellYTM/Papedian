import { WorkForm } from '../work-form';
import { App, Notice, requireApiVersion, Setting, TFile } from 'obsidian';
import { Citation, crossrefCitations } from '../references/citation';
import { ReferenceLibrary } from '../references/library';
import { planRefMove, RefMove, relocateRefs } from '../references/relocate';
import { referenceWrites } from '../references/ref-paths';
import { saveReferences } from '../references/save';
import { hasReferences } from '../references/section';
import { fillMissingPaperLinks } from '../repair-paper-links';
import { CrossrefUnavailable, lookupRecord, PaperMetadata } from './crossref';
import { MetadataEditor } from './editor';
import { normalizeDoi } from './doi';
import { applyWork, fieldIsEmpty, isMetaNote, missingProperties, OLD_REF_DIRECTORY, readNoteProperties, storedDoi } from './note';
import { pdfDois, sourcePdf } from './pdf';

interface BatchRow {
	file: TFile;
	stored?: string;
	input: string;
	hint: string;
}

interface Preview {
	row: BatchRow;
	doi: string;
	work?: PaperMetadata;
	editor?: MetadataEditor;
	fields: string[];
	refs: Citation[];
	message: string;
}

export async function previewPaper(app: App, row: BatchRow, doi: string, enabled: () => boolean): Promise<Preview> {
	const content = await app.vault.read(row.file);
	const props = readNoteProperties(content);
	if (storedDoi(props) !== row.stored) throw new Error('フォームを開いてから DOI が変更されました。');
	const existing = hasReferences(content);
	const result: Preview = { row, doi, fields: [], refs: [], message: existing ? '参考文献は記入済み' : '' };
	const fields = ['title', 'author', 'year', 'journal'];
	const missing = fields.some(field => fieldIsEmpty(props, field));
	if (existing && row.stored && !missing) {
		result.editor = new MetadataEditor(props, { Doi: doi });
		return result;
	}
	if (!enabled()) throw new Error('Crossref への照会が無効です。');
	const record = await lookupRecord(doi, enabled);
	result.work = record.work;
	result.editor = new MetadataEditor(props, record.work);
	result.fields = Object.keys(missingProperties(props, record.work));
	if (!existing) {
		result.refs = crossrefCitations(record.references);
		result.message = result.refs.length ? `参考文献の候補 ${result.refs.length} 件` : 'Crossref から取得できた参考文献は0件';
	}
	return result;
}

export class BatchMetadataModal extends WorkForm {
	private closed = false;
	private rows: BatchRow[] = [];
	private problems: string[] = [];
	private moves: RefMove[] = [];
	private moveSelected = true;

	constructor(app: App, private enabled: () => boolean, private lookupCited = () => false) { super(app); }

	onClose() { this.closed = true; this.contentEl?.empty(); }

	async onOpen() {
		this.titleEl.setText('すべてのファイルの書誌情報・参考文献・PDFと翻訳へのリンクを一括補完');
		if (!requireApiVersion('1.5.7')) {
			this.contentEl.setText('Obsidian 1.5.7 以降が必要です。');
			return;
		}
		const files = this.app.vault.getMarkdownFiles().filter(file => file.path.startsWith(OLD_REF_DIRECTORY + '/') || isMetaNote(file)).sort((a, b) =>
			a.name.localeCompare(b.name, 'ja', { numeric: true }) || a.path.localeCompare(b.path));
		const progress = this.contentEl.createEl('p');
		for (const file of files) {
			if (this.closed) return;
			progress.setText('DOI を確認中：' + file.name);
			try {
				const content = await this.app.vault.cachedRead(file);
				const props = readNoteProperties(content);
				const move = planRefMove(file, props);
				if (move) this.moves.push(move);
				if (move || !isMetaNote(file) || !this.enabled()) continue;
				const stored = storedDoi(props);
				let input = stored ?? '';
				let hint = stored ? '登録済み' : '';
				if (!stored) {
					const pdf = sourcePdf(this.app, file, content);
					if (pdf) {
						const ids = await pdfDois(this.app, pdf).catch((): string[] => []);
						if (ids.length === 1) { input = ids[0]!; hint = 'PDF から取得した候補'; }
						else if (ids.length) hint = 'PDF の候補：' + ids.join('、');
					}
				}
				this.rows.push({ file, stored, input, hint });
			} catch (error) { this.problems.push(file.path + '：' + String(error)); }
		}
		if (!this.closed) this.form();
	}

	private form() {
		this.contentEl.empty();
		if (!this.enabled()) this.contentEl.createEl('p', { text: 'Crossref はオフです。旧形式の移行のみ利用できます。' });
		else this.contentEl.createEl('p', { text: '空欄の行は書誌情報・リンク補完をスキップします。未所蔵ノートの移動は下のスイッチで選択できます。' });
		for (const row of this.rows) {
			new Setting(this.contentEl).setName(row.file.path).setDesc(row.hint).addText(t =>
				t.setPlaceholder('DOI').setValue(row.input).onChange(v => { row.input = v.trim(); }));
		}
		for (const problem of this.problems) this.contentEl.createEl('p', { text: problem });
		if (this.moves.length) {
			new Setting(this.contentEl).setName(`旧未所蔵メタ・旧引用ノート ${this.moves.length} 件を 99_refs/ の引用ノートに移行`)
				.addToggle(t => t.setValue(this.moveSelected).onChange(value => { this.moveSelected = value; }));
		}
		if (!this.rows.length && !this.moves.length) { this.contentEl.createEl('p', { text: this.enabled() ? '対象のメタノートがありません。' : '移行対象がありません。書誌情報の補完には Crossref を有効にしてください。' }); return; }
		new Setting(this.contentEl).addButton(b => b.setButtonText(this.enabled() ? 'Crossref に照会して確認' : '移行先を確認').setCta().onClick(() => this.preview()));
	}

	private async preview() {
		const selected = this.rows.filter(r => r.input);
		if (!selected.length && !(this.moveSelected && this.moves.length)) { new Notice('処理する DOI を1件以上入力してください。'); return; }
		for (const row of selected) {
			const doi = normalizeDoi(row.input);
			if (!doi || (row.stored && doi !== row.stored)) {
				new Notice(row.file.name + '：正しい DOI を入力してください。登録済み DOI は変更できません。');
				return;
			}
		}
		this.contentEl.empty();
		const progress = this.contentEl.createEl('p');
		const previews: Preview[] = [];
		let stopped: string | undefined;
		// After Crossref refuses or fails, papers that need a lookup are skipped.
		const lookup = () => {
			if (stopped) throw new Error('Crossref への照会を中止したため未確認');
			return !this.closed && this.enabled();
		};
		for (const row of selected) {
			if (this.closed) return;
			const doi = normalizeDoi(row.input)!;
			progress.setText('確認中：' + row.file.name);
			try { previews.push(await previewPaper(this.app, row, doi, lookup)); }
			catch (error) {
				if (error instanceof CrossrefUnavailable) {
					stopped = error.message;
					new Notice('Crossref への照会を中止しました。' + stopped, 0);
				}
				previews.push({ row, doi, fields: [], refs: [], message: String(error) + '（リンクのみ確認）' });
			}
		}
		if (this.closed) return;
		this.contentEl.empty();
		this.contentEl.createEl('p', { text: `${selected.length} 件を確認しました。反映時に原本と翻訳へのリンクも補完します。` });
		if (stopped) this.contentEl.createEl('p', { cls: 'mod-warning', text: 'Crossref への照会を途中で中止しました：' + stopped });
		if (this.moveSelected && this.moves.length) {
			const details = this.contentEl.createEl('details');
			details.createEl('summary', { text: `99_refs/ への移動予定：${this.moves.length} 件` });
			for (const move of this.moves) details.createEl('p', { text: move.from + ' → ' + move.to });
		}
		for (const item of previews) {
			const details = this.contentEl.createEl('details');
			details.createEl('summary', { text: [item.row.file.name, item.work?.title, item.message].filter(Boolean).join(' · ') });
			details.createEl('p', { text: item.doi + '／補完項目：' + (item.fields.join('、') || 'なし') });
			item.editor?.render(details);
			if (item.refs.length) {
				const list = details.createEl('ol');
				for (const ref of item.refs) list.createEl('li', { text: ref.text });
			}
		}
		new Setting(this.contentEl).addButton(b => b.setButtonText('入力に戻る').onClick(() => this.form()))
			.addButton(b => b.setButtonText('一括で反映').setCta().onClick(() => this.apply(previews, !!stopped)));
	}

	private async apply(items: Preview[], lookupStopped: boolean) {
		if (referenceWrites.has(this.app)) { new Notice('別の参考文献を更新中です。'); return; }
		const reviewed = new Map<Preview, ReturnType<MetadataEditor['review']>>();
		for (const item of items) {
			try { if (item.editor) reviewed.set(item, item.editor.review()); }
			catch (error) { new Notice(item.row.file.name + '：' + String(error)); return; }
		}
		referenceWrites.add(this.app);
		this.contentEl.empty();
		const progress = this.contentEl.createEl('p');
		try {
			if (this.moveSelected && this.moves.length) {
				const result = await relocateRefs(this.app, this.moves, () => !this.closed);
				if (this.closed) return;
				if (result.moved) this.contentEl.createEl('p', { text: `99_refs/ へ ${result.moved} 件移動しました。` });
				for (const error of result.errors) this.contentEl.createEl('p', { text: error });
			}
			let library: ReferenceLibrary | undefined;
			for (const item of items) {
				if (this.closed) return;
				const file = item.row.file;
				progress.setText('反映中：' + file.name);
				const messages: string[] = [];
				try {
					const edit = reviewed.get(item);
					if (edit && (item.work || edit.corrections.length)) {
						const count = await applyWork(this.app, file, item.row.stored, edit.work, edit.corrections);
						messages.push(`書誌情報 ${count} 項目反映`);
					}
					if (this.closed) return;
					if (item.refs.length) {
						if (!library) {
							const index = new ReferenceLibrary(this.app, () => !lookupStopped && !this.closed && this.lookupCited(), () => !this.closed);
							await index.load();
							library = index;
						}
						if (this.closed) return;
						const changed = await saveReferences(this.app, file, item.doi, item.refs, undefined, { library, active: () => !this.closed });
						messages.push(changed ? '参考文献を反映' : '参考文献の追加なし');
					} else messages.push(item.message);
				} catch (error) { messages.push(String(error)); }
				if (this.closed) return;
				try {
					const props = readNoteProperties(await this.app.vault.cachedRead(file));
					if (props.status !== '未所蔵') messages.push(await fillMissingPaperLinks(this.app, file) ? 'リンクを補完' : 'リンク記入済み');
				} catch (error) { messages.push(String(error)); }
				if (!this.closed) this.contentEl.createEl('p', { text: file.name + '：' + messages.join('／') });
			}
			progress.setText('一括処理が完了しました。');
		} catch (error) { if (!this.closed) progress.setText(String(error)); }
		finally { referenceWrites.delete(this.app); }
	}
}

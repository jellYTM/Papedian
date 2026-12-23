import { App, Command, Modal, Notice } from 'obsidian';

interface Entry {
	command: Command;
	label: string;
	enabled: boolean;
}

export function groupCommands(commands: Command[], query: string) {
	const terms = query.normalize('NFKC').toLowerCase().trim().split(/\s+/);
	const groups = new Map<string, Entry[]>();
	for (const command of commands) {
		const name = command.name.normalize('NFKC').toLowerCase();
		if (!terms.every(term => name.includes(term))) continue;
		const parts = /^【([^】]+)】(.+)$/.exec(command.name);
		const group = parts?.[1] ?? 'その他';
		const entries = groups.get(group) ?? [];
		const enabled = command.checkCallback ? !!command.checkCallback(true) : !!command.callback;
		entries.push({ command, label: parts?.[2] ?? command.name, enabled });
		groups.set(group, entries);
	}
	return groups;
}

export async function runCommand(command: Command) {
	if (command.checkCallback) return !!command.checkCallback(false);
	if (!command.callback) return false;
	await command.callback();
	return true;
}

export class CommandMenu extends Modal {
	constructor(app: App, private commands: Command[]) { super(app); }

	onOpen() {
		this.titleEl.setText('Papedian のコマンド一覧');
		const input = this.contentEl.createEl('input', {
			cls: 'papedian-command-search', type: 'search',
			attr: { placeholder: 'ジャンル・操作名で検索', 'aria-label': 'ジャンル・操作名で検索' },
		});
		const list = this.contentEl.createDiv({ cls: 'papedian-command-list' });
		const render = () => {
			list.empty();
			const groups = groupCommands(this.commands, input.value);
			if (!groups.size) list.createEl('p', { text: '該当するコマンドがありません。' });
			for (const [name, entries] of groups) {
				const section = list.createEl('section');
				section.createEl('h3', { text: name });
				for (const { command, label, enabled } of entries) {
					const button = section.createEl('button', { text: label });
					button.disabled = !enabled;
					if (!enabled && command.id === 'setup-vault') button.createEl('small', { text: '設定済み・実行中' });
					else if (!enabled) button.createEl('small', { text: 'メタノートで利用可' });
					button.onclick = () => {
						this.close();
						void runCommand(command).then(ran => {
							if (!ran) new Notice('現在のノートでは実行できません。');
						}).catch(error => new Notice(String(error)));
					};
				}
			}
			list.scrollTop = 0;
		};
		input.oninput = render;
		this.contentEl.onkeydown = event => {
			if (event.isComposing) return;
			const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>('button:enabled'));
			if (event.key === 'Enter' && event.target === input) {
				event.preventDefault();
				buttons[0]?.click();
			} else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
				event.preventDefault();
				const index = buttons.findIndex(button => button === event.target);
				const next = index + (event.key === 'ArrowDown' ? 1 : -1);
				(next < 0 ? input : buttons[next])?.focus();
			}
		};
		render();
		input.focus();
	}

	onClose() {
		this.contentEl.onkeydown = null;
		this.contentEl.empty();
	}
}

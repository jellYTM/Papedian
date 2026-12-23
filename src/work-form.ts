import type { App } from 'obsidian';

// A form lives for the lifetime of its workspace tab, including while hidden.
export abstract class WorkForm {
	titleEl!: HTMLElement;
	contentEl!: HTMLElement;
	close = () => this.onClose();
	constructor(readonly app: App) {}
	abstract onOpen(): void | Promise<void>;
	abstract onClose(): void;
}

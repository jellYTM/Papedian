import type { YearGroup } from './year-colors';

const fields = {
	search: 'string', showTags: 'boolean', showAttachments: 'boolean', hideUnresolved: 'boolean', showOrphans: 'boolean',
	showArrow: 'boolean', textFadeMultiplier: 'number', nodeSizeMultiplier: 'number', lineSizeMultiplier: 'number',
	centerStrength: 'number', repelStrength: 'number', linkStrength: 'number', linkDistance: 'number',
};

function record(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

function groups(value: unknown): YearGroup[] {
	if (!Array.isArray(value)) throw new Error('色グループを読み取れません。');
	return value.map((group: unknown) => {
		if (!record(group) || typeof group.query !== 'string' || !record(group.color)) throw new Error('色グループの形式が不正です。');
		const { a, rgb } = group.color;
		if (typeof a !== 'number' || !Number.isFinite(a) || a < 0 || a > 1 || typeof rgb !== 'number' ||
			!Number.isInteger(rgb) || rgb < 0 || rgb > 0xffffff) throw new Error('グラフの色が不正です。');
		return { query: group.query, color: { a, rgb } };
	});
}

export function sharedOptions(input: unknown) {
	if (!record(input)) throw new Error('グラフ設定を読み取れません。');
	const options: Record<string, unknown> = { colorGroups: groups(input.colorGroups) };
	for (const [key, type] of Object.entries(fields)) {
		if (!(key in input)) continue;
		const value = input[key];
		if (typeof value !== type || (type === 'number' && !Number.isFinite(value))) throw new Error('グラフ設定を確認してください：' + key);
		options[key] = value;
	}
	return options;
}

export function parsePreset(text: string) {
	const data: unknown = JSON.parse(text);
	if (!record(data) || data.version !== 1) throw new Error('Papedian の共有グラフ設定を確認してください。');
	return { options: sharedOptions(data.options), generated: groups(data.generated) };
}

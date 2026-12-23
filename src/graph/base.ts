import type { GraphSnapshot } from './history';

// Keep the original timestamp so independently initialized vaults sync the same preset.
export const basePreset: GraphSnapshot = {
	"time": 1798011664688,
	"options": {
		"colorGroups": [],
		"search": "-file:\"(translate)\" ",
		"showTags": false,
		"showAttachments": false,
		"hideUnresolved": false,
		"showOrphans": true,
		"showArrow": false,
		"textFadeMultiplier": 0,
		"nodeSizeMultiplier": 0.51,
		"lineSizeMultiplier": 0.706,
		"centerStrength": 0.648713248970312,
		"repelStrength": 12.4,
		"linkStrength": 0.91,
		"linkDistance": 30
	},
	"clusters": {
		"topics": [],
		"source": "mixed",
		"lines": "hover",
		"fade": true
	},
	"showClusters": false,
	"generated": [
		{
			"query": "path:\"01_meta/\" [status:/^read(?!ing)/]",
			"color": {
				"a": 1,
				"rgb": 40563
			}
		},
		{
			"query": "path:\"01_meta/\"",
			"color": {
				"a": 1,
				"rgb": 29362
			}
		}
	],
	"name": "base"
};

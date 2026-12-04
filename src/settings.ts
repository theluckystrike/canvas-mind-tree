import { PluginSettingTab, type SettingDefinitionItem, type Setting } from 'obsidian';
import { sponsorsSettingItems, proNoticeKind, renderProValueCard } from './license/github-obsidian';
import { PRO_UI, isPro } from './pro';
import { DIRECTIONS, type Direction } from './layout';
import type CanvasMindTreePlugin from './main';

export interface CanvasMindTreeSettings {
	/** Tab, Enter and Alt with an arrow key work in a canvas. */
	keys: boolean;
	/** The direction of new cards and of the tidy layout. */
	direction: Direction;
	/** Space between columns of cards. */
	gapH: number;
	/** Space between rows of cards. */
	gapV: number;
	/** Collapsed cards for each canvas file path. Not a control. */
	collapsed: Record<string, string[]>;
}

export const DEFAULT_SETTINGS: CanvasMindTreeSettings = {
	keys: true,
	direction: 'right',
	gapH: 80,
	gapV: 30,
	collapsed: {},
};

export const GAP_MIN = 10;
export const GAP_MAX = 400;

/** First sentences of the Pro notices. */
export const PRO_LEADS = {
	balanced: 'The balanced layout is a Pro feature.',
	radial: 'The radial layout is a Pro feature.',
	outline: 'Outline export is a Pro feature.',
	fromNote: 'A tree from a note is a Pro feature.',
	colors: 'Depth colours are a Pro feature.',
	move: 'Branch moves are a Pro feature.',
} as const;

const DIRECTION_NAMES: Record<Direction, string> = {
	right: 'Left to right',
	left: 'Right to left',
	down: 'Top to bottom',
};

function gap(v: unknown, def: number): number {
	return typeof v === 'number' && Number.isFinite(v) && v >= GAP_MIN && v <= GAP_MAX ? Math.round(v) : def;
}

/** Fills gaps and drops bad values from saved data, so old or hand-edited data.json never breaks the plugin. */
export function normalizeSettings(saved: Partial<CanvasMindTreeSettings> | null | undefined): CanvasMindTreeSettings {
	const s = (saved ?? {}) as Record<string, unknown>;
	const collapsed: Record<string, string[]> = {};
	if (s.collapsed && typeof s.collapsed === 'object' && !Array.isArray(s.collapsed)) {
		for (const [path, ids] of Object.entries(s.collapsed as Record<string, unknown>)) {
			if (!Array.isArray(ids)) continue;
			const clean = ids.filter((i): i is string => typeof i === 'string');
			if (clean.length > 0) collapsed[path] = clean;
		}
	}
	return {
		keys: typeof s.keys === 'boolean' ? s.keys : DEFAULT_SETTINGS.keys,
		direction: (DIRECTIONS as readonly unknown[]).includes(s.direction) ? (s.direction as Direction) : DEFAULT_SETTINGS.direction,
		gapH: gap(s.gapH, DEFAULT_SETTINGS.gapH),
		gapV: gap(s.gapV, DEFAULT_SETTINGS.gapV),
		collapsed,
	};
}

export class CanvasMindTreeSettingTab extends PluginSettingTab {
	plugin: CanvasMindTreePlugin;

	constructor(app: ConstructorParameters<typeof PluginSettingTab>[0], plugin: CanvasMindTreePlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return [
			{
				type: 'group',
				heading: 'Keys',
				items: [
					{
						name: 'Use the mind map keys in a canvas',
						desc: 'Tab adds a child card and Enter adds a sibling card. Alt with an arrow key moves the selection. The keys work only when one card is selected and no card is in edit mode.',
						control: { type: 'toggle', key: 'keys', defaultValue: DEFAULT_SETTINGS.keys },
					},
				],
			},
			{
				type: 'group',
				heading: 'Layout',
				items: [
					{
						name: 'Direction',
						desc: 'Where new child cards go, and the direction of the tidy command.',
						control: { type: 'dropdown', key: 'direction', defaultValue: DEFAULT_SETTINGS.direction, options: { ...DIRECTION_NAMES } },
					},
					{
						name: 'Horizontal gap',
						desc: 'Space between columns of cards, in canvas pixels.',
						control: { type: 'slider', key: 'gapH', defaultValue: DEFAULT_SETTINGS.gapH, min: GAP_MIN, max: GAP_MAX, step: 10 },
					},
					{
						name: 'Vertical gap',
						desc: 'Space between rows of cards, in canvas pixels.',
						control: { type: 'slider', key: 'gapV', defaultValue: DEFAULT_SETTINGS.gapV, min: GAP_MIN, max: GAP_MAX, step: 10 },
					},
				],
			},
			{
				type: 'group',
				heading: 'Pro',
				items: [
					{
						name: 'Pro features',
						desc: isPro()
							? 'Pro is on. Balanced and radial layouts, outline export, a tree from a note, depth colours and branch moves work.'
							: 'Free version has the keys, the tidy command, collapse and all settings. Pro adds six commands.',
					},
				],
			},
			{
				name: 'Pro catalog value',
				visible: () => !this.plugin.pro || proNoticeKind(this.plugin.pro) === 'pitch',
				render: (setting: Setting) => {
					setting.settingEl.empty();
					renderProValueCard(setting.settingEl, {
						pluginId: 'canvas-mind-tree',
						surface: 'settings',
						detail: PRO_UI.proSummary,
						proFeatures: [
							'Balanced and radial mind-map layouts',
							'Outline export and building a tree from a note',
							'Depth colours and drag-free branch moves',
						],
					});
				},
			},
			...(this.plugin.pro ? sponsorsSettingItems(this.plugin.pro, PRO_UI) : []),
		];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		await super.setControlValue(key, value);
		this.plugin.settings = normalizeSettings(this.plugin.settings);
	}
}

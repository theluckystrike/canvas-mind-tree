import { afterEach, describe, expect, it, vi } from 'vitest';
import { App, ItemView } from 'obsidian-test-mocks/obsidian';
import CanvasMindTreePlugin from '../src/main';
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/settings';
import { bindPro, resetPro } from '../src/pro';
import { wrapCanvas, type CanvasHandle } from '../src/adapter';
import type { CData } from '../src/tree';
import manifest from '../manifest.json';
import { sample } from './fixtures';

class FakeCanvas implements CanvasHandle {
	path = 'Map.canvas';
	readonly = false;
	el = document.createElement('div');
	editing = false;
	sel: string[] = ['A'];
	writes = 0;
	edited: string | null = null;
	hidden: ReadonlySet<string> = new Set();
	constructor(public data: CData = sample()) {}
	getData() {
		return structuredClone(this.data);
	}
	setData(d: CData) {
		this.writes++;
		this.data = structuredClone(d);
	}
	selectedIds() {
		return [...this.sel];
	}
	select(id: string) {
		this.sel = [id];
	}
	edit(id: string) {
		this.edited = id;
	}
	isEditing() {
		return this.editing;
	}
	stopEditing() {
		this.editing = false;
	}
	showHidden(n: ReadonlySet<string>) {
		this.hidden = n;
	}
}

async function setup(fake = new FakeCanvas()) {
	const app = App.createConfigured__({ files: { 'notes/a.md': '# Hello\n- one\n' } });
	const plugin = new CanvasMindTreePlugin(app as never, manifest as never);
	await plugin.loadSettings();
	plugin.canvas = () => fake;
	plugin.inCanvasView = () => true;
	return { plugin, fake };
}

function key(k: string, opts: KeyboardEventInit = {}): KeyboardEvent {
	const evt = new KeyboardEvent('keydown', { key: k, cancelable: true, bubbles: true, ...opts });
	Object.defineProperty(evt, 'target', { value: document.body });
	return evt;
}

afterEach(() => resetPro());

describe('CanvasMindTreePlugin', () => {
	it('loads with default settings against an in-memory vault', async () => {
		const { plugin } = await setup();
		expect(plugin.settings).toEqual(DEFAULT_SETTINGS);
		expect(plugin.settings.keys).toBe(true);
		expect(plugin.gaps()).toEqual({ h: 80, v: 30 });
	});

	it('repairs bad saved settings', () => {
		expect(normalizeSettings({ gapH: 5, gapV: 'x' as never, direction: 'up' as never, keys: 1 as never, collapsed: { a: [1, 'b'], c: 'x' } as never })).toEqual({ ...DEFAULT_SETTINGS, collapsed: { a: ['b'] } });
		expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
	});

	it('adds a child on Tab and opens it in edit mode', async () => {
		const { plugin, fake } = await setup();
		const evt = key('Tab');
		plugin.onKey(evt);
		await Promise.resolve();
		expect(evt.defaultPrevented).toBe(true);
		expect(fake.data.nodes).toHaveLength(5);
		const id = fake.data.nodes[4]!.id;
		expect(fake.sel).toEqual([id]);
		expect(fake.edited).toBe(id);
	});

	it('creates no card on Tab while a card is in edit mode', async () => {
		const { plugin, fake } = await setup();
		fake.editing = true;
		const evt = key('Tab');
		plugin.onKey(evt);
		await Promise.resolve();
		expect(evt.defaultPrevented).toBe(false);
		expect(fake.writes).toBe(0);
		expect(fake.data.nodes).toHaveLength(4);
	});

	it('creates no card on Tab in a text field', async () => {
		const { plugin, fake } = await setup();
		const ta = document.createElement('textarea');
		fake.el.appendChild(ta);
		const evt = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
		Object.defineProperty(evt, 'target', { value: ta });
		plugin.onKey(evt);
		expect(fake.writes).toBe(0);
	});

	it('leaves the keys alone when the setting is off', async () => {
		const { plugin, fake } = await setup();
		plugin.settings.keys = false;
		plugin.onKey(key('Tab'));
		expect(fake.writes).toBe(0);
	});

	it('ends the edit and adds a sibling on Mod+Enter', async () => {
		vi.useFakeTimers();
		try {
			const { plugin, fake } = await setup();
			fake.editing = true;
			plugin.onKey(key('Enter', { ctrlKey: true }));
			expect(fake.editing).toBe(false);
			await vi.advanceTimersByTimeAsync(100);
			expect(fake.data.nodes).toHaveLength(5);
		} finally {
			vi.useRealTimers();
		}
	});

	it('moves the selection with Alt and an arrow key, also from a root', async () => {
		const { plugin, fake } = await setup();
		fake.sel = ['R'];
		plugin.onKey(key('ArrowLeft', { altKey: true }));
		await Promise.resolve();
		expect(fake.sel).toEqual(['R']);
		plugin.onKey(key('ArrowRight', { altKey: true }));
		await Promise.resolve();
		expect(fake.sel).toEqual(['A']);
	});

	it('runs no Pro command without a license', async () => {
		const { plugin, fake } = await setup();
		const before = fake.getData();
		const run = vi.fn();
		plugin.proRun('balanced', run);
		expect(run).not.toHaveBeenCalled();
		plugin.proRun('radial', () => plugin.tidyTree(fake, 'radial'));
		plugin.proRun('colors', () => plugin.colorTree(fake));
		expect(fake.data).toEqual(before);
		expect(fake.writes).toBe(0);
	});

	it('runs a Pro command with a license', async () => {
		const { plugin, fake } = await setup();
		bindPro({ isPro: () => true, onChange: () => () => undefined } as never);
		plugin.proRun('colors', () => plugin.colorTree(fake));
		expect(fake.writes).toBe(1);
		expect(fake.data.nodes[0]!.color).toBe('1');
	});

	it('collapses and expands a branch and keeps the state for the canvas file', async () => {
		const { plugin, fake } = await setup();
		vi.spyOn(plugin, 'saveData').mockResolvedValue();
		plugin.toggleCollapse(fake);
		expect(plugin.settings.collapsed['Map.canvas']).toEqual(['A']);
		expect([...fake.hidden]).toEqual(['C']);
		plugin.toggleCollapse(fake);
		expect(plugin.settings.collapsed['Map.canvas']).toBeUndefined();
		expect(fake.hidden.size).toBe(0);
	});

	it('tidies only the tree of the selected card', async () => {
		const data = sample();
		data.nodes.push({ id: 'Z', type: 'text', x: 5000, y: 5000, width: 10, height: 10 });
		const { plugin, fake } = await setup(new FakeCanvas(data));
		plugin.tidyTree(fake, 'right');
		expect(fake.data.nodes.find((n) => n.id === 'Z')).toMatchObject({ x: 5000, y: 5000 });
	});

	it('changes nothing on a read only canvas', async () => {
		const { plugin, fake } = await setup();
		fake.readonly = true;
		plugin.add(fake, 'child');
		expect(fake.writes).toBe(0);
	});

	it('cancels pending finish-and-sibling and cleans up state on onunload', async () => {
		vi.useFakeTimers();
		try {
			const { plugin, fake } = await setup();
			fake.editing = true;
			const pending = plugin.runKey(fake, 'finish-and-sibling');
			plugin.onunload();
			await vi.advanceTimersByTimeAsync(100);
			await pending;
			expect(fake.writes).toBe(0);
			expect(plugin.pro).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('adapter', () => {
	it('gives null for a view that is not a canvas or has no canvas API', () => {
		expect(wrapCanvas(null)).toBeNull();
		expect(wrapCanvas({ canvas: {} })).toBeNull();
		const v = Object.create(ItemView.prototype) as { getViewType: () => string; canvas?: unknown; file?: unknown };
		v.getViewType = () => 'canvas';
		v.file = { path: 'x.canvas' };
		v.canvas = { getData: () => ({ nodes: [], edges: [] }) };
		expect(wrapCanvas(v)).toBeNull();
		// Selection and cards are there, but no way to write or save.
		v.canvas = { getData: () => ({ nodes: [], edges: [] }), selection: new Set(), nodes: new Map() };
		expect(wrapCanvas(v)).toBeNull();
		v.canvas = { getData: () => ({ nodes: [], edges: [] }), setData: () => undefined, selection: new Set(), nodes: new Map() };
		expect(wrapCanvas(v)).toBeNull();
	});

	it('wraps a canvas with the full API and puts old data back after a failed write', () => {
		const v = Object.create(ItemView.prototype) as Record<string, unknown>;
		v.getViewType = () => 'canvas';
		v.file = { path: 'x.canvas' };
		v.containerEl = document.createElement('div');
		let data: unknown = { nodes: [], edges: [] };
		let fail = true;
		const saves: number[] = [];
		v.canvas = {
			getData: () => data,
			setData: (d: unknown) => {
				// A half write: the data changes, then the call throws.
				data = d;
				if (fail) {
					fail = false;
					throw new Error('x');
				}
			},
			requestSave: () => saves.push(1),
			selection: new Set(),
			nodes: new Map(),
		};
		const h = wrapCanvas(v)!;
		expect(h).not.toBeNull();
		expect(() => h.setData({ nodes: [{ id: 'a', type: 'text', x: 0, y: 0, width: 1, height: 1 }], edges: [] })).toThrow();
		expect(data).toEqual({ nodes: [], edges: [] });
		h.setData({ nodes: [{ id: 'b', type: 'text', x: 0, y: 0, width: 1, height: 1 }], edges: [] });
		expect(saves).toHaveLength(1);
		expect(h.selectedIds()).toEqual([]);
	});
});

// Tests for the R1B review of s1112a (lanes/R1B/review.tsv D1 to D3, faults R4 to R6).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App, ItemView, Notice } from 'obsidian-test-mocks/obsidian';
import CanvasMindTreePlugin from '../src/main';
import { resetPro, bindPro } from '../src/pro';
import { API_MISSING, wrapCanvas } from '../src/adapter';
import { splitBranch } from '../src/pro-ops';
import type { CData, CEdge } from '../src/tree';
import manifest from '../manifest.json';
import { edge, node, sample } from './fixtures';

const CMDS = ['add-child', 'add-sibling', 'select-parent', 'select-child', 'select-next', 'select-previous', 'tidy', 'toggle-collapse', 'expand-all', 'tidy-balanced', 'tidy-radial', 'export-outline', 'tree-from-note', 'depth-colors', 'move-branch'];
const PRO_CMDS = ['tidy-balanced', 'tidy-radial', 'export-outline', 'tree-from-note', 'depth-colors', 'move-branch'];

type Cmd = { checkCallback: (c: boolean) => boolean };
const cmd = (p: CanvasMindTreePlugin, id: string) => (p as unknown as { commands__: Map<string, Cmd> }).commands__.get(id)!;
const tick = () => new Promise((r) => setTimeout(r, 30));

afterEach(() => {
	resetPro();
	vi.restoreAllMocks();
});

/** A view with a raw canvas like the internal one. */
function rawView(data: CData, o: { readonly?: boolean; editing?: boolean; throwGet?: boolean } = {}) {
	const v = Object.create(ItemView.prototype) as Record<string, unknown>;
	v.getViewType = () => 'canvas';
	v.file = { path: 'Map.canvas' };
	v.containerEl = document.createElement('div');
	const state = { data: structuredClone(data), writes: 0 };
	const c = {
		readonly: o.readonly === true,
		getData: () => {
			if (o.throwGet) throw new TypeError('changed API');
			return structuredClone(state.data);
		},
		setData: (d: CData) => {
			state.writes++;
			state.data = structuredClone(d);
		},
		requestSave: () => undefined,
		selection: new Set([{ id: 'A', isEditing: o.editing === true }]),
		nodes: new Map(data.nodes.map((n) => [n.id, { id: n.id }])),
		selectOnly: () => undefined,
	};
	v.canvas = c;
	return { v, state };
}

async function loaded() {
	const app = App.createConfigured__({ files: { 'notes/a.md': '# Hello\n- one\n' } });
	const plugin = new CanvasMindTreePlugin(app as never, manifest as never);
	vi.spyOn(plugin, 'saveData').mockResolvedValue();
	await plugin.onload();
	plugin.inCanvasView = () => true;
	const notices: string[] = [];
	vi.spyOn(Notice.prototype as never, 'constructor__' as never).mockImplementation(((m: string | DocumentFragment) => {
		notices.push(typeof m === 'string' ? m : (m.textContent ?? ''));
	}) as never);
	return { app, plugin, notices };
}

const key = (e: CEdge) => `${e.id}:${e.fromNode}>${e.toNode}`;

describe('D1 move-branch keeps every edge', () => {
	it('keeps cross edges in the old canvas and moves the inside edges', () => {
		const before = sample();
		before.edges.push(edge('C', 'B', 'cross'), edge('B', 'C', 'back'), edge('R', 'C', 'skip'));
		const s = splitBranch(before, 'A', 'Branch.canvas', () => 'L')!;
		const inside = new Set(['A', 'C']);
		const map = (id: string) => (inside.has(id) ? 'L' : id);
		const expected = before.edges.filter((e) => !(inside.has(e.fromNode) && inside.has(e.toNode))).map((e) => key({ ...e, fromNode: map(e.fromNode), toNode: map(e.toNode) }));
		expect(s.kept.edges.map(key).sort()).toEqual(expected.sort());
		expect(s.moved.edges.map(key)).toEqual(['A-C:A>C']);
		// Every edge is in one canvas, and each end of each edge is a card of that canvas.
		expect(new Set([...s.kept.edges, ...s.moved.edges].map((e) => e.id))).toEqual(new Set(before.edges.map((e) => e.id)));
		const keptIds = new Set(s.kept.nodes.map((n) => n.id));
		for (const e of s.kept.edges) expect(keptIds.has(e.fromNode) && keptIds.has(e.toNode)).toBe(true);
		const movedIds = new Set(s.moved.nodes.map((n) => n.id));
		for (const e of s.moved.edges) expect(movedIds.has(e.fromNode) && movedIds.has(e.toNode)).toBe(true);
	});
});

describe('D2 adapter and Pro gate', () => {
	it('reports a read-only canvas, and the commands change nothing on it', async () => {
		const { plugin, notices } = await loaded();
		const { v, state } = rawView(sample(), { readonly: true });
		expect(wrapCanvas(v)!.readonly).toBe(true);
		plugin.canvas = () => wrapCanvas(v);
		for (const id of ['add-child', 'add-sibling', 'tidy']) cmd(plugin, id).checkCallback(false);
		expect(state.writes).toBe(0);
		expect(notices.filter((n) => n.includes('read only'))).toHaveLength(3);
		plugin.unload();
	});

	it('reports edit mode of a selected card, and Tab then adds no card', async () => {
		const { plugin } = await loaded();
		const { v, state } = rawView(sample(), { editing: true });
		expect(wrapCanvas(v)!.isEditing()).toBe(true);
		expect(wrapCanvas(rawView(sample()).v)!.isEditing()).toBe(false);
		plugin.canvas = () => wrapCanvas(v);
		const evt = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
		Object.defineProperty(evt, 'target', { value: document.body });
		plugin.onKey(evt);
		await tick();
		expect(evt.defaultPrevented).toBe(false);
		expect(state.writes).toBe(0);
		plugin.unload();
	});

	it('runs no Pro command through its command without a license', async () => {
		const { app, plugin, notices } = await loaded();
		const create = vi.spyOn(app.vault, 'create');
		const { v, state } = rawView(sample());
		plugin.canvas = () => wrapCanvas(v);
		for (const id of PRO_CMDS) cmd(plugin, id).checkCallback(false);
		await tick();
		expect(state.writes).toBe(0);
		expect(create).not.toHaveBeenCalled();
		expect(notices.filter((n) => n.includes('a Pro feature'))).toHaveLength(PRO_CMDS.length);
		plugin.unload();
	});

	it('runs a Pro command through its command with a license', async () => {
		const { plugin } = await loaded();
		bindPro({ isPro: () => true, onChange: () => () => undefined } as never);
		const { v, state } = rawView(sample());
		plugin.canvas = () => wrapCanvas(v);
		cmd(plugin, 'move-branch').checkCallback(false);
		await tick();
		expect(state.writes).toBe(1);
		plugin.unload();
	});
});

describe('D3 a throwing canvas API', () => {
	it('gives a notice and no error in all 15 commands', async () => {
		const { plugin, notices } = await loaded();
		bindPro({ isPro: () => true, onChange: () => () => undefined } as never);
		const { v, state } = rawView(sample(), { throwGet: true });
		plugin.canvas = () => wrapCanvas(v);
		const rejections: unknown[] = [];
		const onRej = (r: unknown) => rejections.push(r);
		process.on('unhandledRejection', onRej);
		try {
			for (const id of CMDS) expect(() => cmd(plugin, id).checkCallback(false), id).not.toThrow();
			await tick();
		} finally {
			process.off('unhandledRejection', onRej);
		}
		expect(rejections).toEqual([]);
		expect(state.writes).toBe(0);
		// tree-from-note opens a note picker first and reads the canvas only after a pick.
		expect(notices.filter((n) => n === API_MISSING).length).toBeGreaterThanOrEqual(CMDS.length - 1);
		plugin.unload();
	});
});

describe('fixture use', () => {
	it('node helper', () => expect(node('a').id).toBe('a'));
});

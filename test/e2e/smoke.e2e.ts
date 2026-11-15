import { browser, expect } from '@wdio/globals';
import { obsidianPage } from 'wdio-obsidian-service';
import { pluginId, reloadPlugin } from './load';

describe(`${pluginId} smoke test`, function () {
	it('is enabled and reloads with no console errors', async function () {
		const state = await reloadPlugin(pluginId);
		expect(state).toEqual({ enabled: true, reloaded: true, errors: [] });
	});

	it('adds a child card with Tab in a real canvas', async function () {
		await obsidianPage.openFile('Tree.canvas');
		const result = await browser.executeObsidian(async ({ app }, id) => {
			const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
			await wait(800);
			const plugin = (app as unknown as { plugins: { plugins: Record<string, { canvas(): { select(id: string): void; getData(): { nodes: { id: string; color?: string }[]; edges: { fromNode: string }[] } } | null }> } }).plugins.plugins[id]!;
			const h = plugin.canvas();
			if (!h) return { api: false, nodes: 0, color: null as string | null, parent: null as string | null };
			h.select('root');
			await wait(200);
			(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
			await wait(600);
			const d = h.getData();
			const child = d.nodes.find((n) => n.id !== 'root');
			return { api: true, nodes: d.nodes.length, color: child?.color ?? null, parent: d.edges[0]?.fromNode ?? null };
		}, pluginId);
		expect(result).toEqual({ api: true, nodes: 2, color: '4', parent: 'root' });
	});
});

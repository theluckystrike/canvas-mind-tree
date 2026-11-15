// s1115a A1. eslint-plugin-obsidianmd 0.6.0 (the directory scanner rules) flagged the global document in src/main.ts
// (lines 67, 69, 108, 191) and instanceof HTMLIFrameElement in src/adapter.ts:171. The fix reads the main window
// document from the workspace and uses instanceOf. These tests pin the old behaviour.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from 'obsidian-test-mocks/obsidian';
import CanvasMindTreePlugin from '../src/main';
import { watchCardFrames } from '../src/adapter';
import { resetPro } from '../src/pro';
import manifest from '../manifest.json';

afterEach(() => {
	resetPro();
	vi.restoreAllMocks();
	document.body.empty();
});

async function loaded() {
	const app = App.createConfigured__({ files: {} });
	const plugin = new CanvasMindTreePlugin(app as never, manifest as never);
	vi.spyOn(plugin, 'saveData').mockResolvedValue();
	const spy = vi.spyOn(plugin, 'registerDomEvent');
	await plugin.onload();
	return { app, plugin, spy };
}

describe('main window document', () => {
	it('is the document the workspace lives in, and gets the key handler', async () => {
		const { app, spy } = await loaded();
		expect(app.workspace.containerEl.doc).toBe(document);
		expect(spy.mock.calls.filter((c) => c[1] === 'keydown').map((c) => c[0])).toEqual([document]);
	});

	it('clears the hidden and collapsed marks of the main document on unload', async () => {
		const { plugin } = await loaded();
		const a = document.body.createDiv({ cls: 'cmt-hidden' });
		const b = document.body.createDiv({ cls: 'cmt-collapsed other' });
		plugin.onunload();
		expect(a.hasClass('cmt-hidden')).toBe(false);
		expect(b.className).toBe('other');
	});
	// A key on document.body still counts as a key in the canvas: tests/plugin.test.ts key() fires every key with that target.
});

describe('watchCardFrames with instanceOf', () => {
	it('adds the key handler to a focused card iframe once, and ignores other focused elements', () => {
		const card = document.body.createDiv({ cls: 'canvas-node' });
		const frame = card.createEl('iframe');
		const keys: string[] = [];
		const w = watchCardFrames(document, (e) => keys.push(e.key));
		const input = document.body.createEl('input');
		input.focus();
		w.check();
		frame.focus();
		w.check();
		w.check();
		frame.contentWindow!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
		expect(keys).toEqual(['Enter']);
		w.dispose();
		frame.contentWindow!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
		expect(keys).toEqual(['Enter']);
	});

	it('ignores an iframe outside a card', () => {
		const frame = document.body.createEl('iframe');
		const keys: string[] = [];
		const w = watchCardFrames(document, (e) => keys.push(e.key));
		frame.focus();
		w.check();
		frame.contentWindow?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
		expect(keys).toEqual([]);
		w.dispose();
	});
});

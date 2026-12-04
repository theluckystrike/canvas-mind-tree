import { FuzzySuggestModal, Notice, Plugin, TFile, normalizePath, type App } from 'obsidian';
import type { SponsorsManager } from './license/index';
import { createGitHubSponsors } from './license/github-obsidian';
import { SPONSORS, bindPro, isPro, proNotice, resetPro } from './pro';
import { DEFAULT_SETTINGS, PRO_LEADS, CanvasMindTreeSettingTab, normalizeSettings, type CanvasMindTreeSettings } from './settings';
import { API_MISSING, activeCanvas, activeIsCanvas, clearMarks, watchCardFrames, type CanvasHandle } from './adapter';
import { applyPositions, fitEdgeSides, tidy, type Gaps, type Layout } from './layout';
import { addChild, addSibling, hiddenBy, keyAction, navigate, pruneCollapsed, randomId, toggleCollapsed, type AddResult, type KeyAction, type Move } from './ops';
import { branchFileName, branchOutline, depthColors, outlineTree, splitBranch } from './pro-ops';
import { buildForest, nodeLabel, rootOf } from './tree';

/** How often to ask the license state whether a check is due. It sends a request only when signed in and due (7 days). */
const PRO_TICK_MS = 6 * 60 * 60 * 1000;
/** Time for the canvas to store the text of a card after its edit mode ends. */
const EDIT_END_MS = 50;

const MOVES: Record<string, Move> = { parent: 'parent', 'child-select': 'child', next: 'next', previous: 'previous' };

function isTextField(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	return target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.closest('.cm-editor') !== null;
}

class NotePicker extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		private readonly pick: (file: TFile) => void,
		private readonly onClosed?: () => void,
	) {
		super(app);
		this.setPlaceholder('Pick a note to build a tree from its headings and lists');
	}
	getItems(): TFile[] {
		return this.app.vault.getMarkdownFiles();
	}
	getItemText(item: TFile): string {
		return item.path;
	}
	onChooseItem(item: TFile): void {
		this.pick(item);
	}
	onClose(): void {
		this.onClosed?.();
		super.onClose();
	}
}

export default class CanvasMindTreePlugin extends Plugin {
	settings: CanvasMindTreeSettings = { ...DEFAULT_SETTINGS, collapsed: {} };
	/** GitHub Sponsors Pro state. Created in onload; null before that. */
	pro: SponsorsManager | null = null;
	/** Gives the active canvas. Tests replace it. */
	canvas: () => CanvasHandle | null = () => activeCanvas(this.app);
	/** True when the active view is a canvas. Tests replace it. */
	inCanvasView: () => boolean = () => activeIsCanvas(this.app);
	private settingTab: CanvasMindTreeSettingTab | null = null;
	/** Adds the key handler to the focused card iframe. */
	private checkFrames: () => void = () => undefined;
	private stopped = false;
	private pickers = new Set<NotePicker>();

	async onload(): Promise<void> {
		await this.loadSettings();
		// No request here: a Pro request needs a GitHub sign in first (Settings, Pro, Sign in with GitHub).
		const pro = createGitHubSponsors(this.app, this.manifest.id, SPONSORS, this);
		pro.init();
		this.pro = pro;
		bindPro(pro);
		this.register(pro.onChange(() => this.settingTab?.update()));
		this.settingTab = new CanvasMindTreeSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);

		// No default hotkeys. The keys in a canvas come from this handler, and only when the setting is on.
		// The document of the main window (the workspace lives there), not the global, so popout-safe code reads the same.
		const doc = this.app.workspace.containerEl.doc;
		this.registerDomEvent(doc, 'keydown', (evt: KeyboardEvent) => this.onKey(evt), { capture: true });
		// Mod+Enter in edit mode: the card editor is an iframe with its own window.
		const frames = watchCardFrames(doc, (evt, frame) => this.onKey(evt, frame));
		this.checkFrames = frames.later;
		this.register(frames.dispose);

		this.canvasCommand('add-child', 'Add a child card', (h) => this.add(h, 'child'));
		this.canvasCommand('add-sibling', 'Add a sibling card', (h) => this.add(h, 'sibling'));
		this.canvasCommand('select-parent', 'Select the parent card', (h) => this.move(h, 'parent'));
		this.canvasCommand('select-child', 'Select the first child card', (h) => this.move(h, 'child'));
		this.canvasCommand('select-next', 'Select the next sibling card', (h) => this.move(h, 'next'));
		this.canvasCommand('select-previous', 'Select the previous sibling card', (h) => this.move(h, 'previous'));
		this.canvasCommand('tidy', 'Tidy this tree', (h) => this.tidyTree(h, this.settings.direction));
		this.canvasCommand('toggle-collapse', 'Collapse or expand this branch', (h) => this.toggleCollapse(h));
		this.canvasCommand('expand-all', 'Expand all branches of this canvas', (h) => this.expandAll(h));
		this.canvasCommand('tidy-balanced', 'Tidy this tree as a balanced map', (h) => this.proRun('balanced', () => this.tidyTree(h, 'balanced')));
		this.canvasCommand('tidy-radial', 'Tidy this tree as a radial map', (h) => this.proRun('radial', () => this.tidyTree(h, 'radial')));
		this.canvasCommand('export-outline', 'Export this branch as an outline note', (h) => this.proRun('outline', () => this.exportOutline(h)));
		this.canvasCommand('tree-from-note', 'Build a tree from the outline of a note', (h) => this.proRun('fromNote', () => this.pickNote(h)));
		this.canvasCommand('depth-colors', 'Colour this tree by depth', (h) => this.proRun('colors', () => this.colorTree(h)));
		this.canvasCommand('move-branch', 'Move this branch to a new canvas', (h) => this.proRun('move', () => this.moveBranch(h)));

		this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.refreshMarks()));
		this.registerEvent(this.app.workspace.on('layout-change', () => this.refreshMarks()));
		this.registerEvent(
			this.app.vault.on('rename', (file, oldPath) => {
				const ids = this.settings.collapsed[oldPath];
				if (!ids) return;
				delete this.settings.collapsed[oldPath];
				this.settings.collapsed[file.path] = ids;
				void this.saveSettings();
			}),
		);

		this.app.workspace.onLayoutReady(() => {
			if (this.stopped) return;
			void pro.refresh();
			this.registerInterval(window.setInterval(() => void pro.refresh(), PRO_TICK_MS));
		});
	}

	onunload(): void {
		this.stopped = true;
		for (const picker of this.pickers) {
			try {
				picker.close();
			} catch {
				/* ignore */
			}
		}
		this.pickers.clear();
		try {
			clearMarks(this.app.workspace.containerEl.doc);
		} catch {
			/* ignore */
		}
		this.settingTab = null;
		this.pro = null;
		this.checkFrames = () => undefined;
		resetPro();
	}

	async loadSettings(): Promise<void> {
		this.settings = normalizeSettings((await this.loadData()) as Partial<CanvasMindTreeSettings> | null);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	gaps(): Gaps {
		return { h: this.settings.gapH, v: this.settings.gapV };
	}

	/** A command that shows only in a canvas. A canvas with a changed API gets a notice. */
	private canvasCommand(id: string, name: string, run: (h: CanvasHandle) => void | Promise<void>): void {
		this.addCommand({
			id,
			name,
			checkCallback: (checking) => {
				if (!this.inCanvasView()) return false;
				if (checking) return true;
				// A changed canvas API can throw anywhere in a command. The user gets a notice, and no error escapes.
				const fail = () => new Notice(API_MISSING);
				try {
					const h = this.canvas();
					if (!h) {
						fail();
						return true;
					}
					const out = run(h);
					if (out instanceof Promise) out.catch(fail);
				} catch {
					fail();
				}
				return true;
			},
		});
	}

	/** Runs a Pro feature. Without Pro it shows the Pro notice and changes nothing. */
	proRun(feature: keyof typeof PRO_LEADS, run: () => void | Promise<void>): void | Promise<void> {
		if (!isPro()) {
			proNotice(PRO_LEADS[feature]);
			return;
		}
		return run();
	}

	/** The one selected card, or null with a notice. */
	private one(h: CanvasHandle): string | null {
		const ids = h.selectedIds();
		if (ids.length !== 1) {
			new Notice('Select one card first.');
			return null;
		}
		return ids[0]!;
	}

	private writable(h: CanvasHandle): boolean {
		if (!h.readonly) return true;
		new Notice('This canvas is read only. Nothing changed.');
		return false;
	}

	private write(h: CanvasHandle, data: Parameters<CanvasHandle['setData']>[0]): boolean {
		try {
			h.setData(data);
			return true;
		} catch {
			new Notice(API_MISSING);
			return false;
		}
	}

	/** Key handler. frame is the card iframe when the key comes from a card editor. */
	onKey(evt: KeyboardEvent, frame: Element | null = null): void {
		if (!this.settings.keys || evt.isComposing || !this.inCanvasView()) return;
		const h = this.canvas();
		if (!h) return;
		const target = evt.target;
		const inCanvas = frame ? h.el.contains(frame) : (target instanceof Node && (target === target.doc.body || h.el.contains(target)));
		const action = keyAction({
			key: evt.key,
			mod: evt.ctrlKey || evt.metaKey,
			alt: evt.altKey,
			shift: evt.shiftKey,
			inCanvas,
			editing: frame !== null || h.isEditing() || isTextField(target),
			selected: h.selectedIds().length,
			enabled: this.settings.keys,
		});
		if (!action) return;
		evt.preventDefault();
		evt.stopPropagation();
		void this.runKey(h, action);
	}

	async runKey(h: CanvasHandle, action: KeyAction): Promise<void> {
		if (action === 'child') return this.add(h, 'child');
		if (action === 'sibling') return this.add(h, 'sibling');
		if (action === 'finish-and-sibling') {
			h.stopEditing();
			await new Promise<void>((resolve) => window.setTimeout(resolve, EDIT_END_MS));
			if (this.stopped) return;
			return this.add(h, 'sibling');
		}
		this.move(h, MOVES[action]!);
	}

	add(h: CanvasHandle, kind: 'child' | 'sibling'): void {
		const id = this.one(h);
		if (id === null || !this.writable(h)) return;
		const o = { dir: this.settings.direction, gaps: this.gaps(), newId: randomId };
		const data = h.getData();
		let res: AddResult | null;
		if (kind === 'child') {
			// A new child of a collapsed card must show, so the branch opens first.
			if ((this.settings.collapsed[h.path] ?? []).includes(id)) this.setCollapsed(h, (this.settings.collapsed[h.path] ?? []).filter((c) => c !== id));
			res = addChild(data, id, o);
		} else res = addSibling(data, id, o);
		if (!res || !this.write(h, res.data)) return;
		h.select(res.id);
		h.edit(res.id, () => this.checkFrames());
		this.applyMarks(h);
	}

	move(h: CanvasHandle, m: Move): void {
		const id = this.one(h);
		if (id === null) return;
		const data = h.getData();
		const hidden = hiddenBy(data, this.settings.collapsed[h.path] ?? []).nodes;
		const next = navigate(buildForest(data), id, m, this.settings.direction, hidden);
		if (next !== null) h.select(next);
	}

	tidyTree(h: CanvasHandle, layout: Layout): void {
		const id = this.one(h);
		if (id === null || !this.writable(h)) return;
		const data = h.getData();
		const f = buildForest(data);
		if (!f.nodes.has(id)) {
			new Notice('A group is not part of a tree. Select a card.');
			return;
		}
		const pos = tidy(f, rootOf(f, id), layout, this.gaps(), new Set(this.settings.collapsed[h.path] ?? []));
		if (this.write(h, fitEdgeSides(applyPositions(data, pos), new Set(pos.keys())))) this.applyMarks(h);
	}

	toggleCollapse(h: CanvasHandle): void {
		const id = this.one(h);
		if (id === null) return;
		const f = buildForest(h.getData());
		if ((f.children.get(id) ?? []).length === 0) {
			new Notice('This card has no child cards.');
			return;
		}
		this.setCollapsed(h, toggleCollapsed(f, this.settings.collapsed[h.path] ?? [], id));
	}

	expandAll(h: CanvasHandle): void {
		this.setCollapsed(h, []);
	}

	private setCollapsed(h: CanvasHandle, ids: string[]): void {
		const clean = pruneCollapsed(h.getData(), ids);
		if (clean.length > 0) this.settings.collapsed[h.path] = clean;
		else delete this.settings.collapsed[h.path];
		void this.saveSettings();
		this.applyMarks(h);
	}

	applyMarks(h: CanvasHandle): void {
		const collapsed = this.settings.collapsed[h.path] ?? [];
		const hidden = hiddenBy(h.getData(), collapsed);
		h.showHidden(hidden.nodes, hidden.edges, new Set(collapsed));
	}

	private refreshMarks(): void {
		const h = this.canvas();
		if (h) this.applyMarks(h);
	}

	private async uniquePath(dir: string, name: string): Promise<string> {
		const dot = name.lastIndexOf('.');
		const base = dot > 0 ? name.slice(0, dot) : name;
		const ext = dot > 0 ? name.slice(dot) : '';
		for (let i = 0; i < 10000; i++) {
			const p = normalizePath(`${dir ? `${dir}/` : ''}${base}${i === 0 ? '' : ` ${i}`}${ext}`);
			if (!(await this.app.vault.adapter.exists(p))) return p;
		}
		throw new Error('Could not find an available file path.');
	}

	private folderOf(path: string): string {
		const p = typeof path === 'string' ? path.replace(/\\/g, '/') : '';
		return p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
	}

	async exportOutline(h: CanvasHandle): Promise<void> {
		const id = this.one(h);
		if (id === null) return;
		const data = h.getData();
		const n = buildForest(data).nodes.get(id);
		if (!n) return;
		const path = await this.uniquePath(this.folderOf(h.path), branchFileName(nodeLabel(n)).replace(/\.canvas$/, ' outline.md'));
		await this.app.vault.create(path, branchOutline(data, id));
		new Notice(`Canvas Mind Tree wrote the outline to ${path}.`);
	}

	private pickNote(h: CanvasHandle): void {
		if (!this.writable(h)) return;
		const picker = new NotePicker(
			this.app,
			(file) => void this.treeFromNote(h, file),
			() => {
				this.pickers.delete(picker);
			},
		);
		this.pickers.add(picker);
		picker.open();
	}

	async treeFromNote(h: CanvasHandle, file: TFile): Promise<void> {
		const md = await this.app.vault.cachedRead(file);
		const res = outlineTree(h.getData(), file.basename, md, this.settings.direction, this.gaps(), randomId);
		if (!this.write(h, res.data)) return;
		h.select(res.root);
		this.applyMarks(h);
	}

	colorTree(h: CanvasHandle): void {
		const id = this.one(h);
		if (id === null || !this.writable(h)) return;
		const data = h.getData();
		const f = buildForest(data);
		if (!f.nodes.has(id)) return;
		this.write(h, depthColors(data, rootOf(f, id)));
	}

	async moveBranch(h: CanvasHandle): Promise<void> {
		const id = this.one(h);
		if (id === null || !this.writable(h)) return;
		const data = h.getData();
		const n = buildForest(data).nodes.get(id);
		if (!n) return;
		const path = await this.uniquePath(this.folderOf(h.path), branchFileName(nodeLabel(n)));
		const split = splitBranch(data, id, path, randomId);
		if (!split) return;
		// The new canvas is written first. The old canvas changes only after that worked.
		await this.app.vault.create(path, JSON.stringify(split.moved, null, '\t'));
		if (this.write(h, split.kept)) {
			h.select(split.link);
			this.applyMarks(h);
			new Notice(`Canvas Mind Tree moved the branch to ${path}.`);
		}
	}
}

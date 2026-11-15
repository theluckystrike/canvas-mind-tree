// The only file that uses the internal canvas API of Obsidian. That API is not public and can change.
// Each function checks the shape first. When a part is missing, it gives null and the plugin shows a notice and changes nothing.
import { ItemView, type App } from 'obsidian';
import { cleanData, type CData } from './tree';

export const API_MISSING = 'Canvas Mind Tree cannot use this canvas. The canvas API of this Obsidian version is different. Nothing changed.';

/** What the plugin needs from one open canvas. Tests give their own object. */
export interface CanvasHandle {
	/** The vault path of the canvas file. */
	path: string;
	readonly: boolean;
	getData(): CData;
	/** Replaces the canvas data and saves the file. The canvas adds one undo tier for it. */
	setData(data: CData): void;
	selectedIds(): string[];
	select(id: string): void;
	/** Starts edit mode on a card, then calls after. */
	edit(id: string, after?: () => void): void;
	/** A card is in edit mode. */
	isEditing(): boolean;
	/** Ends the edit mode of a card. */
	stopEditing(): void;
	/** Hides cards and edges of collapsed branches, and marks collapsed cards. */
	showHidden(nodes: ReadonlySet<string>, edges: ReadonlySet<string>, collapsed: ReadonlySet<string>): void;
	/** The root element of the canvas view. */
	el: HTMLElement;
}

type Fn = (...args: unknown[]) => unknown;
interface RawNode {
	id?: unknown;
	nodeEl?: unknown;
	isEditing?: unknown;
	startEditing?: unknown;
	blur?: unknown;
}
interface RawEdge {
	id?: unknown;
	lineGroupEl?: unknown;
	lineEndGroupEl?: unknown;
}
interface RawCanvas {
	getData?: unknown;
	setData?: unknown;
	importData?: unknown;
	requestSave?: unknown;
	selection?: unknown;
	nodes?: unknown;
	edges?: unknown;
	selectOnly?: unknown;
	deselectAll?: unknown;
	select?: unknown;
	readonly?: unknown;
	wrapperEl?: unknown;
}

const isFn = (v: unknown): v is Fn => typeof v === 'function';
const HIDDEN = 'cmt-hidden';
/** Wait before edit mode starts on a new card. */
export const EDIT_DELAY_MS = 120;
const COLLAPSED = 'cmt-collapsed';

function elOf(v: unknown): Element | null {
	return v instanceof Element ? v : null;
}

/** Wraps the canvas of a view, or gives null when the view is not a canvas or the API is missing. */
export function wrapCanvas(view: unknown): CanvasHandle | null {
	if (!(view instanceof ItemView) || view.getViewType() !== 'canvas') return null;
	const c = (view as unknown as { canvas?: RawCanvas }).canvas;
	const file = (view as unknown as { file?: { path?: unknown } }).file;
	if (!c || typeof file?.path !== 'string') return null;
	if (!isFn(c.getData) || !(isFn(c.setData) || isFn(c.importData)) || !isFn(c.requestSave)) return null;
	if (!(c.selection instanceof Set) || !(c.nodes instanceof Map)) return null;
	const nodes = c.nodes as Map<string, RawNode>;
	const edges = c.edges instanceof Map ? (c.edges as Map<string, RawEdge>) : new Map<string, RawEdge>();
	const path = file.path;
	const write = (data: CData) => {
		if (isFn(c.setData)) c.setData.call(c, data);
		else (c.importData as Fn).call(c, data, true);
	};
	const editingNode = (): RawNode | null => {
		for (const n of c.selection as Set<RawNode>) if (n.isEditing === true) return n;
		return null;
	};
	return {
		path,
		readonly: c.readonly === true,
		el: view.containerEl,
		getData: () => cleanData((c.getData as Fn).call(c)),
		setData: (data) => {
			const before = cleanData((c.getData as Fn).call(c));
			try {
				write(data);
			} catch (err) {
				// Put the old data back, so a half write never stays on the canvas.
				write(before);
				throw err;
			}
			(c.requestSave as Fn).call(c);
		},
		selectedIds: () => [...(c.selection as Set<RawNode>)].map((n) => n.id).filter((id): id is string => typeof id === 'string'),
		select: (id) => {
			const n = nodes.get(id);
			if (!n) return;
			if (isFn(c.selectOnly)) c.selectOnly.call(c, n);
			else if (isFn(c.deselectAll) && isFn(c.select)) {
				c.deselectAll.call(c);
				c.select.call(c, n);
			}
		},
		edit: (id, after) => {
			// The canvas draws a new card in the next frames. Edit mode works only after that.
			window.setTimeout(() => {
				const n = nodes.get(id);
				if (n && isFn(n.startEditing)) n.startEditing.call(n);
				after?.();
			}, EDIT_DELAY_MS);
		},
		isEditing: () => editingNode() !== null,
		stopEditing: () => {
			const n = editingNode();
			if (n && isFn(n.blur)) n.blur.call(n);
			else if (isFn(c.deselectAll)) c.deselectAll.call(c);
		},
		showHidden: (hn, he, collapsed) => {
			for (const [id, n] of nodes) {
				const el = elOf(n.nodeEl);
				el?.toggleClass(HIDDEN, hn.has(id));
				el?.toggleClass(COLLAPSED, collapsed.has(id));
			}
			for (const [id, e] of edges) {
				elOf(e.lineGroupEl)?.toggleClass(HIDDEN, he.has(id));
				elOf(e.lineEndGroupEl)?.toggleClass(HIDDEN, he.has(id));
			}
		},
	};
}

/** The canvas of the active view, or null. */
export function activeCanvas(app: App): CanvasHandle | null {
	return wrapCanvas(app.workspace.getActiveViewOfType(ItemView));
}

/** True when the active view is a canvas, also when its API is missing. */
export function activeIsCanvas(app: App): boolean {
	return app.workspace.getActiveViewOfType(ItemView)?.getViewType() === 'canvas';
}

/** Removes the classes of this plugin from every element in the document (plugin unload). */
export function clearMarks(doc: Document): void {
	for (const cls of [HIDDEN, COLLAPSED]) doc.querySelectorAll(`.${cls}`).forEach((el) => el.removeClass(cls));
}

/** Wait before the frame check after a click or a key. Edit mode needs this time to start. */
const FRAME_CHECK_MS = 200;

/**
 * A card in edit mode has its editor in an iframe, so its keys never reach the main document,
 * and no focus event tells the main document about it. After each double click, pointer up and key up,
 * this adds the key handler to the window of the focused card iframe, one time for each window.
 * check() runs the same test at once, later() after the wait. dispose() removes all handlers.
 */
export function watchCardFrames(doc: Document, onKey: (evt: KeyboardEvent, frame: HTMLIFrameElement) => void): { check: () => void; later: () => void; dispose: () => void } {
	const done = new WeakSet<Window>();
	const removers: (() => void)[] = [];
	const timers = new Set<number>();
	const check = () => {
		const frame = doc.activeElement;
		if (!frame || !frame.instanceOf(HTMLIFrameElement) || !frame.closest('.canvas-node')) return;
		let win: Window | null = null;
		try {
			win = frame.contentWindow;
		} catch {
			win = null;
		}
		if (!win || done.has(win)) return;
		done.add(win);
		const handler = (e: KeyboardEvent) => onKey(e, frame);
		win.addEventListener('keydown', handler, { capture: true });
		removers.push(() => win.removeEventListener('keydown', handler, { capture: true }));
	};
	const later = () => {
		const t = window.setTimeout(() => {
			timers.delete(t);
			check();
		}, FRAME_CHECK_MS);
		timers.add(t);
	};
	const events = ['dblclick', 'pointerup', 'keyup'] as const;
	for (const e of events) doc.addEventListener(e, later, { capture: true });
	return {
		check,
		later,
		dispose: () => {
			for (const e of events) doc.removeEventListener(e, later, { capture: true });
			for (const t of timers) window.clearTimeout(t);
			timers.clear();
			for (const r of removers.splice(0)) r();
		},
	};
}

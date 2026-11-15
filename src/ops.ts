// Pure. Card operations on JSON Canvas data. Each one returns new data and never changes its input.
import { crossAxis, freeSlot, type Direction, type Gaps } from './layout';
import { buildForest, orderedChildren, subtree, type CData, type CEdge, type CNode, type Forest } from './tree';

export const NEW_WIDTH = 250;
export const NEW_HEIGHT = 60;

export interface AddOptions {
	dir: Direction;
	gaps: Gaps;
	/** Gives a new id that is not in the set. */
	newId: (taken: ReadonlySet<string>) => string;
}

export interface AddResult {
	data: CData;
	/** The id of the new card. */
	id: string;
}

/** A canvas colour is a preset "1" to "6" or a hex colour. Anything else is not copied. */
export function copyColor(color: unknown): string | null {
	if (typeof color !== 'string') return null;
	if (/^[1-6]$/.test(color)) return color;
	if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(color)) return color;
	return null;
}

/** Edge sides for a direction. */
export function sides(dir: Direction): { fromSide: string; toSide: string } {
	if (dir === 'left') return { fromSide: 'left', toSide: 'right' };
	if (dir === 'down') return { fromSide: 'bottom', toSide: 'top' };
	return { fromSide: 'right', toSide: 'left' };
}

/** A random 16 character hex id, like the ids of Obsidian canvas cards. */
export function randomId(taken: ReadonlySet<string>): string {
	for (;;) {
		const b = new Uint8Array(8);
		crypto.getRandomValues(b);
		const id = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
		if (!taken.has(id)) return id;
	}
}

function takenIds(data: CData): Set<string> {
	return new Set<string>([...data.nodes.map((n) => n.id), ...data.edges.map((e) => e.id)]);
}

function addUnder(data: CData, parent: CNode, start: { x: number; y: number }, o: AddOptions): AddResult {
	const taken = takenIds(data);
	const id = o.newId(taken);
	taken.add(id);
	const edgeId = o.newId(taken);
	const axis = crossAxis(o.dir);
	const gap = axis === 'y' ? o.gaps.v : o.gaps.h;
	const rect = freeSlot(data.nodes, { x: start.x, y: start.y, width: NEW_WIDTH, height: NEW_HEIGHT }, axis, gap);
	const node: CNode = { id, type: 'text', text: '', x: Math.round(rect.x), y: Math.round(rect.y), width: NEW_WIDTH, height: NEW_HEIGHT };
	const color = copyColor(parent.color);
	if (color !== null) node.color = color;
	const edge: CEdge = { id: edgeId, fromNode: parent.id, toNode: id, ...sides(o.dir) };
	return { data: { ...data, nodes: [...data.nodes, node], edges: [...data.edges, edge] }, id };
}

/** Adds a child card next to the card, after its last child, and joins them with an edge. */
export function addChild(data: CData, parentId: string, o: AddOptions): AddResult | null {
	const f = buildForest(data);
	const p = f.nodes.get(parentId);
	if (!p) return null;
	const kids = orderedChildren(f, parentId, crossAxis(o.dir));
	const last = kids.length > 0 ? f.nodes.get(kids[kids.length - 1]!)! : null;
	let start: { x: number; y: number };
	if (o.dir === 'right') start = { x: p.x + p.width + o.gaps.h, y: last ? last.y + last.height + o.gaps.v : p.y + p.height / 2 - NEW_HEIGHT / 2 };
	else if (o.dir === 'left') start = { x: p.x - o.gaps.h - NEW_WIDTH, y: last ? last.y + last.height + o.gaps.v : p.y + p.height / 2 - NEW_HEIGHT / 2 };
	else start = { x: last ? last.x + last.width + o.gaps.h : p.x + p.width / 2 - NEW_WIDTH / 2, y: p.y + p.height + o.gaps.v };
	return addUnder(data, p, start, o);
}

/** Adds a sibling card after the card. On a root card it adds a child. */
export function addSibling(data: CData, id: string, o: AddOptions): AddResult | null {
	const f = buildForest(data);
	const n = f.nodes.get(id);
	if (!n) return null;
	const pid = f.parent.get(id);
	if (pid === undefined) return addChild(data, id, o);
	const p = f.nodes.get(pid)!;
	const start = o.dir === 'down' ? { x: n.x + n.width + o.gaps.h, y: n.y } : { x: n.x, y: n.y + n.height + o.gaps.v };
	return addUnder(data, p, start, o);
}

export type Move = 'parent' | 'child' | 'next' | 'previous';

/** The card to select after a move, or null when there is none. Hidden cards are skipped. */
export function navigate(f: Forest, id: string, move: Move, dir: Direction, hidden: ReadonlySet<string> = new Set()): string | null {
	if (!f.nodes.has(id)) return null;
	const axis = crossAxis(dir);
	if (move === 'parent') return f.parent.get(id) ?? null;
	if (move === 'child') return orderedChildren(f, id, axis).find((k) => !hidden.has(k)) ?? null;
	const pid = f.parent.get(id);
	const sibs = (pid === undefined ? f.roots : orderedChildren(f, pid, axis)).filter((k) => !hidden.has(k) || k === id);
	const i = sibs.indexOf(id);
	const j = move === 'next' ? i + 1 : i - 1;
	return sibs[j] ?? null;
}

/** The collapse set after a toggle on one card. A card with no children is never collapsed. */
export function toggleCollapsed(f: Forest, collapsed: readonly string[], id: string): string[] {
	if (collapsed.includes(id)) return collapsed.filter((c) => c !== id);
	if ((f.children.get(id) ?? []).length === 0) return [...collapsed];
	return [...collapsed, id];
}

/** The cards and edges that the collapse set hides. A collapsed card itself stays in view. */
export function hiddenBy(data: CData, collapsed: readonly string[]): { nodes: Set<string>; edges: Set<string> } {
	const f = buildForest(data);
	const nodes = new Set<string>();
	for (const c of collapsed) {
		if (!f.nodes.has(c)) continue;
		for (const id of subtree(f, c)) if (id !== c) nodes.add(id);
	}
	const edges = new Set(data.edges.filter((e) => nodes.has(e.toNode) || nodes.has(e.fromNode)).map((e) => e.id));
	return { nodes, edges };
}

/** Drops ids of cards that are gone or have no children, so plugin data does not grow. */
export function pruneCollapsed(data: CData, collapsed: readonly string[]): string[] {
	const f = buildForest(data);
	return [...new Set(collapsed)].filter((c) => (f.children.get(c) ?? []).length > 0);
}

export type KeyAction = 'child' | 'sibling' | 'finish-and-sibling' | 'parent' | 'child-select' | 'next' | 'previous';

export interface KeyState {
	key: string;
	mod: boolean;
	alt: boolean;
	shift: boolean;
	/** A canvas view has the focus. */
	inCanvas: boolean;
	/** A card is in edit mode, or a text field has the focus. */
	editing: boolean;
	/** The number of selected cards. */
	selected: number;
	/** The default keys setting. */
	enabled: boolean;
}

/** What a key press does. Null means the plugin leaves the key to Obsidian. */
export function keyAction(s: KeyState): KeyAction | null {
	if (!s.enabled || !s.inCanvas || s.selected !== 1) return null;
	if (s.editing) return s.key === 'Enter' && s.mod && !s.alt && !s.shift ? 'finish-and-sibling' : null;
	if (s.mod || s.shift) return null;
	if (s.alt) {
		if (s.key === 'ArrowLeft') return 'parent';
		if (s.key === 'ArrowRight') return 'child-select';
		if (s.key === 'ArrowDown') return 'next';
		if (s.key === 'ArrowUp') return 'previous';
		return null;
	}
	if (s.key === 'Tab') return 'child';
	if (s.key === 'Enter') return 'sibling';
	return null;
}

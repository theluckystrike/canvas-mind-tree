// Pure. Tree layouts and the free-slot search. No Obsidian import.
import { orderedChildren, subtree, type CData, type CNode, type Forest } from './tree';

/** Free directions. */
export type Direction = 'right' | 'left' | 'down';
/** Pro layouts. */
export type ProLayout = 'balanced' | 'radial';
export type Layout = Direction | ProLayout;

export const DIRECTIONS: readonly Direction[] = ['right', 'left', 'down'];

export interface Gaps {
	/** Space between columns of cards, in canvas pixels. */
	h: number;
	/** Space between rows of cards, in canvas pixels. */
	v: number;
}

export interface Pos {
	x: number;
	y: number;
}

export interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** The axis where siblings line up for a direction. */
export function crossAxis(dir: Layout): 'x' | 'y' {
	return dir === 'down' ? 'x' : 'y';
}

/** Children that the layout places. A collapsed card is a leaf. */
function kids(f: Forest, id: string, dir: Layout, collapsed: ReadonlySet<string>): string[] {
	return collapsed.has(id) ? [] : orderedChildren(f, id, crossAxis(dir));
}

/** The size of the block of a subtree along the cross axis. */
function extent(f: Forest, id: string, dir: Direction, gaps: Gaps, collapsed: ReadonlySet<string>, memo: Map<string, number>, list?: string[]): number {
	const hit = memo.get(id);
	if (hit !== undefined && list === undefined) return hit;
	const n = f.nodes.get(id)!;
	const own = dir === 'down' ? n.width : n.height;
	const sib = dir === 'down' ? gaps.h : gaps.v;
	const ks = list ?? kids(f, id, dir, collapsed);
	let total = 0;
	for (const k of ks) total += extent(f, k, dir, gaps, collapsed, memo);
	if (ks.length > 1) total += sib * (ks.length - 1);
	const out = Math.max(own, total);
	if (list === undefined) memo.set(id, out);
	return out;
}

/** Places the children of a card whose position is known, in one direction. */
function placeChildren(f: Forest, id: string, ks: string[], dir: Direction, gaps: Gaps, collapsed: ReadonlySet<string>, memo: Map<string, number>, out: Map<string, Pos>): void {
	const n = f.nodes.get(id)!;
	const p = out.get(id)!;
	const sib = dir === 'down' ? gaps.h : gaps.v;
	let total = 0;
	for (const k of ks) total += extent(f, k, dir, gaps, collapsed, memo);
	if (ks.length > 1) total += sib * (ks.length - 1);
	const center = dir === 'down' ? p.x + n.width / 2 : p.y + n.height / 2;
	let start = center - total / 2;
	for (const k of ks) {
		const c = f.nodes.get(k)!;
		const block = extent(f, k, dir, gaps, collapsed, memo);
		let pos: Pos;
		if (dir === 'right') pos = { x: p.x + n.width + gaps.h, y: start + block / 2 - c.height / 2 };
		else if (dir === 'left') pos = { x: p.x - gaps.h - c.width, y: start + block / 2 - c.height / 2 };
		else pos = { x: start + block / 2 - c.width / 2, y: p.y + n.height + gaps.v };
		out.set(k, { x: Math.round(pos.x), y: Math.round(pos.y) });
		placeChildren(f, k, kids(f, k, dir, collapsed), dir, gaps, collapsed, memo, out);
		start += block + sib;
	}
}

function finite(v: number | undefined, fallback = 0): number {
	return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/**
 * New positions for the tree under root. The root keeps its place.
 * Only cards of this tree get a position, so other cards never move.
 */
export function tidy(f: Forest, root: string, layout: Layout, gaps: Gaps, collapsed: ReadonlySet<string> = new Set()): Map<string, Pos> {
	const out = new Map<string, Pos>();
	const r = f.nodes.get(root);
	if (!r) return out;
	const safeGaps: Gaps = { h: Math.max(0, finite(gaps?.h, 0)), v: Math.max(0, finite(gaps?.v, 0)) };
	out.set(root, { x: finite(r.x, 0), y: finite(r.y, 0) });
	if (layout === 'radial') return radial(f, root, safeGaps, collapsed, out);
	const memo = new Map<string, number>();
	if (layout === 'balanced') {
		const ks = kids(f, root, 'right', collapsed);
		const half = Math.ceil(ks.length / 2);
		placeChildren(f, root, ks.slice(0, half), 'right', safeGaps, collapsed, memo, out);
		placeChildren(f, root, ks.slice(half), 'left', safeGaps, collapsed, new Map(), out);
		return out;
	}
	placeChildren(f, root, kids(f, root, layout, collapsed), layout, safeGaps, collapsed, memo, out);
	return out;
}

/** Leaf count of a subtree, for the angle of each branch. */
function leaves(f: Forest, id: string, collapsed: ReadonlySet<string>, memo: Map<string, number>): number {
	const hit = memo.get(id);
	if (hit !== undefined) return hit;
	const ks = kids(f, id, 'right', collapsed);
	const n = ks.length === 0 ? 1 : ks.reduce((s, k) => s + leaves(f, k, collapsed, memo), 0);
	memo.set(id, n);
	return n;
}

/** Pro radial layout. Each ring is one depth, and each branch gets an angle in proportion to its leaves. */
function radial(f: Forest, root: string, gaps: Gaps, collapsed: ReadonlySet<string>, out: Map<string, Pos>): Map<string, Pos> {
	const r = f.nodes.get(root)!;
	const cx = r.x + r.width / 2;
	const cy = r.y + r.height / 2;
	let size = 0;
	for (const id of subtree(f, root)) {
		const n = f.nodes.get(id)!;
		size = Math.max(size, n.width, n.height);
	}
	const ring = size + Math.max(gaps.h, gaps.v);
	const memo = new Map<string, number>();
	const walk = (id: string, from: number, to: number, depth: number) => {
		const ks = kids(f, id, 'right', collapsed);
		const total = ks.reduce((s, k) => s + leaves(f, k, collapsed, memo), 0);
		if (total <= 0) return;
		let a = from;
		for (const k of ks) {
			const span = ((to - from) * leaves(f, k, collapsed, memo)) / total;
			const mid = a + span / 2;
			const c = f.nodes.get(k)!;
			const rad = ring * (depth + 1);
			out.set(k, { x: Math.round(cx + rad * Math.cos(mid) - c.width / 2), y: Math.round(cy + rad * Math.sin(mid) - c.height / 2) });
			walk(k, a, a + span, depth + 1);
			a += span;
		}
	};
	walk(root, -Math.PI / 2, (3 * Math.PI) / 2, 0);
	return out;
}

/** Canvas data with the new positions. Cards with no new position stay as they are. */
export function applyPositions(data: CData, pos: Map<string, Pos>): CData {
	return { ...data, nodes: data.nodes.map((n) => (pos.has(n.id) ? { ...n, ...pos.get(n.id)! } : n)) };
}

/** True when two rects overlap, with a margin around b. */
export function overlaps(a: Rect, b: Rect, margin = 0): boolean {
	const m = finite(margin, 0);
	return a.x < b.x + b.width + m && b.x < a.x + a.width + m && a.y < b.y + b.height + m && b.y < a.y + a.height + m;
}

/**
 * Moves rect along the cross axis until it overlaps no card. Groups do not count, because cards sit inside them.
 * Gives up after 500 moves and returns the last place.
 */
export function freeSlot(nodes: readonly CNode[], rect: Rect, axis: 'x' | 'y', gap: number): Rect {
	const out = { ...rect };
	const list: readonly CNode[] = Array.isArray(nodes) ? nodes : [];
	const safeGap = Math.max(0, finite(gap, 0));
	const margin = Math.max(0, Math.min(safeGap, 20));
	for (let i = 0; i < 500; i++) {
		const hit = list.find((n) => n && n.type !== 'group' && overlaps(out, n, margin));
		if (!hit) return out;
		if (axis === 'y') out.y = hit.y + hit.height + safeGap;
		else out.x = hit.x + hit.width + safeGap;
	}
	return out;
}

/**
 * Sets the sides of each edge between two cards of the set, from the places of the cards.
 * A child to the right gets right to left, a child below gets bottom to top, and so on.
 */
export function fitEdgeSides(data: CData, ids: ReadonlySet<string>): CData {
	const byId = new Map(data.nodes.map((n) => [n.id, n]));
	return {
		...data,
		edges: data.edges.map((e) => {
			const a = byId.get(e.fromNode);
			const b = byId.get(e.toNode);
			if (!a || !b || !ids.has(a.id) || !ids.has(b.id)) return e;
			const dx = b.x + b.width / 2 - (a.x + a.width / 2);
			const dy = b.y + b.height / 2 - (a.y + a.height / 2);
			if (Math.abs(dx) >= Math.abs(dy)) return { ...e, fromSide: dx >= 0 ? 'right' : 'left', toSide: dx >= 0 ? 'left' : 'right' };
			return { ...e, fromSide: dy >= 0 ? 'bottom' : 'top', toSide: dy >= 0 ? 'top' : 'bottom' };
		}),
	};
}

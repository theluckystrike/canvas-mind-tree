// Pure. Builds a forest of trees from JSON Canvas data. No Obsidian import.

/** One card of a canvas, as JSON Canvas stores it. Unknown fields stay as they are. */
export interface CNode {
	id: string;
	type: string;
	x: number;
	y: number;
	width: number;
	height: number;
	color?: string;
	text?: string;
	file?: string;
	url?: string;
	label?: string;
	[key: string]: unknown;
}

/** One edge of a canvas. */
export interface CEdge {
	id: string;
	fromNode: string;
	toNode: string;
	fromSide?: string;
	toSide?: string;
	[key: string]: unknown;
}

export interface CData {
	nodes: CNode[];
	edges: CEdge[];
	[key: string]: unknown;
}

export interface Forest {
	nodes: Map<string, CNode>;
	/** Child id to parent id. */
	parent: Map<string, string>;
	/** Parent id to child ids, in edge order. */
	children: Map<string, string[]>;
	/** Child id to the id of the edge from its parent. */
	parentEdge: Map<string, string>;
	/** Nodes with no parent, in canvas order. */
	roots: string[];
}

/** Takes canvas data that can be broken or partial and gives clean arrays. */
export function cleanData(raw: unknown): CData {
	const r = (raw ?? {}) as { nodes?: unknown; edges?: unknown };
	const nodes = Array.isArray(r.nodes) ? (r.nodes as CNode[]).filter((n) => n && typeof n.id === 'string') : [];
	const edges = Array.isArray(r.edges) ? (r.edges as CEdge[]).filter((e) => e && typeof e.id === 'string' && typeof e.fromNode === 'string' && typeof e.toNode === 'string') : [];
	return { ...(r as object), nodes, edges };
}

/** True when a is b or an ancestor of b. Stops after one walk of the forest, so a bad map cannot loop. */
function isAncestorOrSelf(parent: Map<string, string>, a: string, b: string): boolean {
	let cur: string | undefined = b;
	const seen = new Set<string>();
	while (cur !== undefined && !seen.has(cur)) {
		if (cur === a) return true;
		seen.add(cur);
		cur = parent.get(cur);
	}
	return false;
}

/**
 * The parent of a card is the fromNode of an edge into it. Group nodes are not tree nodes.
 * A card keeps the first parent edge only. An edge that makes a cycle is not a tree edge.
 */
export function buildForest(data: CData): Forest {
	const nodes = new Map<string, CNode>();
	for (const n of data.nodes) if (n.type !== 'group') nodes.set(n.id, n);
	const parent = new Map<string, string>();
	const children = new Map<string, string[]>();
	const parentEdge = new Map<string, string>();
	for (const e of data.edges) {
		const from = e.fromNode;
		const to = e.toNode;
		if (!nodes.has(from) || !nodes.has(to) || from === to) continue;
		if (parent.has(to)) continue;
		if (isAncestorOrSelf(parent, to, from)) continue;
		parent.set(to, from);
		parentEdge.set(to, e.id);
		const list = children.get(from) ?? [];
		list.push(to);
		children.set(from, list);
	}
	const roots = [...nodes.keys()].filter((id) => !parent.has(id));
	return { nodes, parent, children, parentEdge, roots };
}

/** The root of the tree of a card. */
export function rootOf(f: Forest, id: string): string {
	let cur = id;
	const seen = new Set<string>([cur]);
	for (let p = f.parent.get(cur); p !== undefined && !seen.has(p); p = f.parent.get(cur)) {
		seen.add(p);
		cur = p;
	}
	return cur;
}

/** The depth of a card in its tree. A root has depth 0. */
export function depthOf(f: Forest, id: string): number {
	let d = 0;
	const seen = new Set<string>([id]);
	for (let p = f.parent.get(id); p !== undefined && !seen.has(p); p = f.parent.get(p)) {
		seen.add(p);
		d++;
	}
	return d;
}

/** The card and all cards under it, parents before children. */
export function subtree(f: Forest, id: string): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	const stack = [id];
	while (stack.length > 0) {
		const cur = stack.pop()!;
		if (seen.has(cur) || !f.nodes.has(cur)) continue;
		seen.add(cur);
		out.push(cur);
		const kids = f.children.get(cur) ?? [];
		for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
	}
	return out;
}

/** Children of a card, sorted along the axis where siblings line up. */
export function orderedChildren(f: Forest, id: string, axis: 'x' | 'y'): string[] {
	const kids = [...(f.children.get(id) ?? [])];
	return kids.sort((a, b) => {
		const na = f.nodes.get(a)!;
		const nb = f.nodes.get(b)!;
		const ca = axis === 'y' ? na.y + na.height / 2 : na.x + na.width / 2;
		const cb = axis === 'y' ? nb.y + nb.height / 2 : nb.x + nb.width / 2;
		return ca - cb;
	});
}

/** A short label of a card for outlines and file names. */
export function nodeLabel(n: CNode): string {
	if (n.type === 'text') return (n.text ?? '').split('\n').find((l) => l.trim() !== '')?.replace(/^#+\s*/, '').trim() ?? '';
	if (n.type === 'file') return n.file ? `[[${n.file.replace(/\.md$/, '')}]]` : '';
	if (n.type === 'link') return n.url ?? '';
	return n.label ?? '';
}

// Pure. The Pro operations. main.ts runs them only when isPro() is true.
import { applyPositions, tidy, type Direction, type Gaps } from './layout';
import { NEW_HEIGHT, NEW_WIDTH, sides } from './ops';
import { buildForest, depthOf, nodeLabel, subtree, type CData, type CEdge, type CNode } from './tree';

/** Default depth theme: the 6 canvas preset colours. */
export const DEPTH_THEME = ['1', '2', '3', '4', '5', '6'];

/** Gives each card of the tree the colour of its depth. Cards outside the tree keep their colour. */
export function depthColors(data: CData, root: string, theme: readonly string[] = DEPTH_THEME): CData {
	const palette: readonly string[] = Array.isArray(theme) ? theme : [];
	if (palette.length === 0) return data;
	const f = buildForest(data);
	const ids = new Set(subtree(f, root));
	return { ...data, nodes: data.nodes.map((n) => (ids.has(n.id) ? { ...n, color: palette[depthOf(f, n.id) % palette.length]! } : n)) };
}

/** The branch as a Markdown list, one item for each card, two spaces for each depth. */
export function branchOutline(data: CData, id: string): string {
	const f = buildForest(data);
	const start = depthOf(f, id);
	const lines: string[] = [];
	for (const k of subtree(f, id)) {
		const n = f.nodes.get(k)!;
		const label = nodeLabel(n).replace(/\s+/g, ' ').trim() || '(empty card)';
		lines.push(`${'  '.repeat(depthOf(f, k) - start)}- ${label}`);
	}
	return lines.join('\n') + '\n';
}

interface Item {
	text: string;
	level: number;
}

/** Headings and list items of a note. Front matter and code blocks are skipped. */
export function outlineItems(md: string): Item[] {
	if (typeof md !== 'string' || md.length === 0) return [];
	const items: Item[] = [];
	const lines = md.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
	let i = 0;
	if (lines[0] === '---') {
		const end = lines.indexOf('---', 1);
		if (end > 0) i = end + 1;
	}
	let fence: string | null = null;
	let headingLevel = 0;
	for (; i < lines.length; i++) {
		const line = lines[i]!;
		const f = /^\s*(`{3,}|~{3,})/.exec(line);
		if (f) {
			if (fence === null) fence = f[1]!;
			else if (f[1]!.startsWith(fence[0]!) && f[1]!.length >= fence.length) fence = null;
			continue;
		}
		if (fence !== null) continue;
		const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
		if (h) {
			headingLevel = h[1]!.length;
			items.push({ text: h[2]!, level: headingLevel });
			continue;
		}
		const li = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line);
		if (li) {
			const indent = li[1]!.replace(/\t/g, '    ').length;
			items.push({ text: li[2]!.trim(), level: headingLevel + 1 + Math.floor(indent / 2) });
		}
	}
	return items;
}

/**
 * A tree of new cards from the outline of a note. The note name is the root.
 * The tree goes to the right of all cards, so it overlaps none.
 */
export function outlineTree(data: CData, title: string, md: string, dir: Direction, gaps: Gaps, newId: (taken: ReadonlySet<string>) => string): { data: CData; root: string } {
	const taken = new Set<string>([...data.nodes.map((n) => n.id), ...data.edges.map((e) => e.id)]);
	const id = () => {
		const v = newId(taken);
		taken.add(v);
		return v;
	};
	const right = data.nodes.reduce((m, n) => Math.max(m, n.x + n.width), 0);
	const top = data.nodes.reduce((m, n) => Math.min(m, n.y), data.nodes.length > 0 ? Infinity : 0);
	const root: CNode = { id: id(), type: 'text', text: `# ${title}`, x: Math.round(data.nodes.length > 0 ? right + gaps.h * 2 : 0), y: Math.round(top), width: NEW_WIDTH, height: NEW_HEIGHT };
	const nodes: CNode[] = [root];
	const edges: CEdge[] = [];
	const stack: { id: string; level: number }[] = [{ id: root.id, level: 0 }];
	for (const it of outlineItems(md)) {
		while (stack.length > 1 && stack[stack.length - 1]!.level >= it.level) stack.pop();
		const n: CNode = { id: id(), type: 'text', text: it.text, x: root.x, y: root.y, width: NEW_WIDTH, height: NEW_HEIGHT };
		nodes.push(n);
		edges.push({ id: id(), fromNode: stack[stack.length - 1]!.id, toNode: n.id, ...sides(dir) });
		stack.push({ id: n.id, level: it.level });
	}
	const part: CData = { nodes, edges };
	let laid = applyPositions(part, tidy(buildForest(part), root.id, dir, gaps));
	// A left or upward tree can reach over other cards. Shift it so its left edge is right of all cards.
	const minX = laid.nodes.reduce((m, n) => Math.min(m, n.x), Infinity);
	if (data.nodes.length > 0 && minX < right + gaps.h) {
		const dx = Math.round(right + gaps.h * 2 - minX);
		laid = { ...laid, nodes: laid.nodes.map((n) => ({ ...n, x: n.x + dx })) };
	}
	return { data: { ...data, nodes: [...data.nodes, ...laid.nodes], edges: [...data.edges, ...laid.edges] }, root: root.id };
}

/**
 * Splits a branch off. moved holds the branch at the origin, with the edges inside it. kept holds the rest,
 * and a new file card that links to the new canvas takes the place of the branch card.
 * Each edge between the branch and a card outside it stays in kept, and its branch end goes to the file card.
 * So every edge stays in one of the two canvases. The file card gets a new id, because the canvas cannot change the type of a card.
 */
export function splitBranch(data: CData, id: string, newPath: string, newId: (taken: ReadonlySet<string>) => string): { kept: CData; moved: CData; link: string } | null {
	const f = buildForest(data);
	const n = f.nodes.get(id);
	if (!n) return null;
	const ids = new Set(subtree(f, id));
	const below = new Set([...ids].filter((k) => k !== id));
	const dx = n.x;
	const dy = n.y;
	const moved: CData = {
		nodes: data.nodes.filter((m) => ids.has(m.id)).map((m) => ({ ...m, x: m.x - dx, y: m.y - dy })),
		edges: data.edges.filter((e) => ids.has(e.fromNode) && ids.has(e.toNode)),
	};
	const linkId = newId(new Set<string>([...data.nodes.map((m) => m.id), ...data.edges.map((e) => e.id)]));
	const link: CNode = { id: linkId, type: 'file', file: newPath, x: n.x, y: n.y, width: Math.max(n.width, NEW_WIDTH), height: Math.max(n.height, NEW_HEIGHT * 2) };
	if (n.color !== undefined) link.color = n.color;
	const kept: CData = {
		...data,
		nodes: data.nodes.filter((m) => !below.has(m.id)).map((m) => (m.id === id ? link : m)),
		edges: data.edges
			.filter((e) => !(ids.has(e.fromNode) && ids.has(e.toNode)))
			.map((e) => (ids.has(e.toNode) ? { ...e, toNode: linkId } : ids.has(e.fromNode) ? { ...e, fromNode: linkId } : e)),
	};
	return { kept, moved, link: linkId };
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** A file name for a branch canvas, from the card text. */
export function branchFileName(label: string): string {
	const raw = typeof label === 'string' ? label : '';
	// eslint-disable-next-line no-control-regex -- Strip C0 controls and DEL for cross-platform file names.
	let clean = raw.replace(/^\uFEFF/, '').replace(/\[\[|\]\]/g, '').replace(/[\\/:*?"<>|#^[\]\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/g, '').slice(0, 60).trim();
	if (WINDOWS_RESERVED.test(clean)) clean = `_${clean}`;
	return `${clean || 'Branch'}.canvas`;
}

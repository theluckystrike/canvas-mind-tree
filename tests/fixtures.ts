import type { CData, CEdge, CNode } from '../src/tree';

export function node(id: string, x = 0, y = 0, extra: Partial<CNode> = {}): CNode {
	return { id, type: 'text', text: id, x, y, width: 100, height: 40, ...extra };
}

export function edge(from: string, to: string, id = `${from}-${to}`): CEdge {
	return { id, fromNode: from, toNode: to };
}

/** A root R with children A and B, and A with child C. */
export function sample(): CData {
	return {
		nodes: [node('R', 0, 0), node('A', 200, -60), node('B', 200, 60), node('C', 400, -60)],
		edges: [edge('R', 'A'), edge('R', 'B'), edge('A', 'C')],
	};
}

let n = 0;
/** Ids n1, n2 and so on. */
export function seqId(taken: ReadonlySet<string>): string {
	for (;;) {
		const id = `n${++n}`;
		if (!taken.has(id)) return id;
	}
}

export function noOverlap(data: CData): boolean {
	const ns = data.nodes.filter((x) => x.type !== 'group');
	for (let i = 0; i < ns.length; i++)
		for (let j = i + 1; j < ns.length; j++) {
			const a = ns[i]!;
			const b = ns[j]!;
			if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) return false;
		}
	return true;
}

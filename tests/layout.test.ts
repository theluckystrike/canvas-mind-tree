import { describe, expect, it } from 'vitest';
import { applyPositions, fitEdgeSides, freeSlot, overlaps, tidy } from '../src/layout';
import { buildForest, rootOf } from '../src/tree';
import { edge, noOverlap, node, sample } from './fixtures';

const gaps = { h: 80, v: 30 };

describe('tidy', () => {
	it('lays out left to right with the gaps of the settings', () => {
		const f = buildForest(sample());
		const p = tidy(f, 'R', 'right', { h: 123, v: 17 });
		expect(p.get('R')).toEqual({ x: 0, y: 0 });
		expect(p.get('A')!.x).toBe(0 + 100 + 123);
		expect(p.get('C')!.x).toBe(223 + 100 + 123);
		expect(p.get('B')!.y - (p.get('A')!.y + 40)).toBe(17);
	});

	it('uses another gap when the setting changes', () => {
		const f = buildForest(sample());
		expect(tidy(f, 'R', 'right', { h: 40, v: 10 }).get('A')!.x).toBe(140);
		expect(tidy(f, 'R', 'down', { h: 40, v: 55 }).get('A')!.y).toBe(40 + 55);
	});

	it('mirrors x for right to left', () => {
		const f = buildForest(sample());
		const r = tidy(f, 'R', 'right', gaps);
		const l = tidy(f, 'R', 'left', gaps);
		expect(l.get('A')!.x).toBe(0 - 80 - 100);
		expect(l.get('C')!.x).toBe(-180 - 80 - 100);
		for (const id of ['A', 'B', 'C']) {
			expect(l.get(id)!.x + 100).toBe(-(r.get(id)!.x - 100));
			expect(l.get(id)!.y).toBe(r.get(id)!.y);
		}
	});

	it('lays out top to bottom', () => {
		const p = tidy(buildForest(sample()), 'R', 'down', gaps);
		expect(p.get('A')!.y).toBe(70);
		expect(p.get('B')!.y).toBe(70);
		expect(p.get('A')!.x).toBeLessThan(p.get('B')!.x);
	});

	it('gives no overlap after a tidy of a messy tree', () => {
		const data = { nodes: [node('R'), node('A'), node('B'), node('C'), node('D'), node('E')], edges: [edge('R', 'A'), edge('R', 'B'), edge('A', 'C'), edge('A', 'D'), edge('B', 'E')] };
		for (const dir of ['right', 'left', 'down', 'balanced', 'radial'] as const) {
			expect(noOverlap(applyPositions(data, tidy(buildForest(data), 'R', dir, gaps)))).toBe(true);
		}
	});

	it('moves no card outside the tree', () => {
		const data = sample();
		data.nodes.push(node('Z', 220, -50), node('Y', 900, 900));
		data.edges.push(edge('Z', 'Y'));
		const f = buildForest(data);
		const p = tidy(f, rootOf(f, 'A'), 'right', gaps);
		expect([...p.keys()].sort()).toEqual(['A', 'B', 'C', 'R']);
		const out = applyPositions(data, p);
		expect(out.nodes.find((n) => n.id === 'Z')).toEqual(node('Z', 220, -50));
		expect(out.nodes.find((n) => n.id === 'Y')).toEqual(node('Y', 900, 900));
	});

	it('treats a collapsed card as a leaf', () => {
		const p = tidy(buildForest(sample()), 'R', 'right', gaps, new Set(['A']));
		expect(p.has('C')).toBe(false);
	});

	it('puts balanced children on both sides', () => {
		const p = tidy(buildForest(sample()), 'R', 'balanced', gaps);
		expect(p.get('A')!.x).toBeGreaterThan(0);
		expect(p.get('B')!.x).toBeLessThan(0);
	});

	it('puts radial children on rings', () => {
		const p = tidy(buildForest(sample()), 'R', 'radial', gaps);
		const d = (id: string) => Math.hypot(p.get(id)!.x + 50 - 50, p.get(id)!.y + 20 - 20);
		expect(Math.round(d('A'))).toBe(Math.round(d('B')));
		expect(d('C')).toBeGreaterThan(d('A'));
	});
});

describe('freeSlot', () => {
	it('moves a rect down past cards in the way and ignores groups', () => {
		const nodes = [node('G', -500, -500, { type: 'group', width: 2000, height: 2000 }), node('A', 0, 0), node('B', 0, 50)];
		const r = freeSlot(nodes, { x: 0, y: 10, width: 100, height: 40 }, 'y', 30);
		expect(nodes.filter((n) => n.type !== 'group').some((n) => overlaps(r, n))).toBe(false);
		expect(r.x).toBe(0);
	});

	it('handles NaN and negative gaps or margins safely in tidy, freeSlot, and overlaps', () => {
		const f = buildForest(sample());
		const pos = tidy(f, 'R', 'right', { h: Number.NaN, v: -20 });
		expect(Number.isFinite(pos.get('A')!.x)).toBe(true);
		expect(Number.isFinite(pos.get('A')!.y)).toBe(true);
		const r = freeSlot([node('A', 0, 0)], { x: 0, y: 0, width: 100, height: 40 }, 'y', Number.NaN);
		expect(Number.isFinite(r.y)).toBe(true);
		expect(overlaps({ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: 5, width: 10, height: 10 }, Number.NaN)).toBe(true);
	});
});

describe('fitEdgeSides', () => {
	it('points each tree edge from the side that faces the child', () => {
		const data = { nodes: [node('R'), node('L', -300, 0), node('D', 0, 300), node('Z', 0, -300)], edges: [edge('R', 'L'), edge('R', 'D'), edge('R', 'Z')] };
		const out = fitEdgeSides(data, new Set(['R', 'L', 'D']));
		expect(out.edges[0]).toMatchObject({ fromSide: 'left', toSide: 'right' });
		expect(out.edges[1]).toMatchObject({ fromSide: 'bottom', toSide: 'top' });
		expect(out.edges[2]).toEqual(edge('R', 'Z'));
	});
});

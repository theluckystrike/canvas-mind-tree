import { describe, expect, it } from 'vitest';
import { addChild, addSibling, copyColor, hiddenBy, keyAction, navigate, pruneCollapsed, randomId, sides, toggleCollapsed, type KeyState } from '../src/ops';
import { buildForest } from '../src/tree';
import { edge, noOverlap, node, sample, seqId } from './fixtures';

const o = { dir: 'right' as const, gaps: { h: 80, v: 30 }, newId: seqId };

describe('addChild', () => {
	it('adds a card to the right with an edge from the parent', () => {
		const data = { nodes: [node('R')], edges: [] };
		const res = addChild(data, 'R', o)!;
		const n = res.data.nodes.find((x) => x.id === res.id)!;
		expect(n.x).toBe(180);
		expect(res.data.edges).toHaveLength(1);
		expect(res.data.edges[0]).toMatchObject({ fromNode: 'R', toNode: res.id, fromSide: 'right', toSide: 'left' });
		expect(buildForest(res.data).parent.get(res.id)).toBe('R');
		expect(data.nodes).toHaveLength(1);
	});

	it('uses the gap setting', () => {
		const res = addChild({ nodes: [node('R')], edges: [] }, 'R', { ...o, gaps: { h: 200, v: 30 } })!;
		expect(res.data.nodes.find((x) => x.id === res.id)!.x).toBe(300);
		const left = addChild({ nodes: [node('R')], edges: [] }, 'R', { ...o, dir: 'left' })!;
		expect(left.data.nodes.find((x) => x.id === left.id)!.x).toBe(-80 - 250);
		expect(left.data.edges[0]).toMatchObject(sides('left'));
	});

	it('copies hex and preset colours of the parent', () => {
		for (const c of ['#ff0000', '#ABC', '#11223344', '1', '4', '6']) {
			const res = addChild({ nodes: [node('R', 0, 0, { color: c })], edges: [] }, 'R', o)!;
			expect(res.data.nodes.find((x) => x.id === res.id)!.color).toBe(c);
		}
		const none = addChild({ nodes: [node('R', 0, 0, { color: 'red' })], edges: [] }, 'R', o)!;
		expect(none.data.nodes.find((x) => x.id === none.id)!.color).toBeUndefined();
		expect(copyColor('7')).toBeNull();
		expect(copyColor(undefined)).toBeNull();
	});

	it('never places a new card over another card', () => {
		const data = { nodes: [node('R'), node('X', 180, -20, { width: 300, height: 200 }), node('Y', 180, 210)], edges: [] };
		const res = addChild(data, 'R', o)!;
		expect(noOverlap(res.data)).toBe(true);
		let d = sample();
		let last = 'R';
		for (let i = 0; i < 6; i++) {
			const r = addChild(d, i % 2 ? last : 'A', o)!;
			d = r.data;
			last = r.id;
			expect(noOverlap(d)).toBe(true);
		}
	});

	it('gives null for an unknown card', () => {
		expect(addChild(sample(), 'nope', o)).toBeNull();
	});
});

describe('addSibling', () => {
	it('adds a sibling under the same parent', () => {
		const res = addSibling(sample(), 'A', o)!;
		expect(buildForest(res.data).parent.get(res.id)).toBe('R');
		expect(noOverlap(res.data)).toBe(true);
	});

	it('adds a child on a root', () => {
		const res = addSibling(sample(), 'R', o)!;
		expect(buildForest(res.data).parent.get(res.id)).toBe('R');
	});
});

describe('navigate', () => {
	const f = buildForest(sample());
	it('moves to the parent, the child and the siblings', () => {
		expect(navigate(f, 'C', 'parent', 'right')).toBe('A');
		expect(navigate(f, 'R', 'child', 'right')).toBe('A');
		expect(navigate(f, 'A', 'next', 'right')).toBe('B');
		expect(navigate(f, 'B', 'previous', 'right')).toBe('A');
		expect(navigate(f, 'B', 'next', 'right')).toBeNull();
	});
	it('gives null for the parent of a root, with no error', () => {
		expect(() => navigate(f, 'R', 'parent', 'right')).not.toThrow();
		expect(navigate(f, 'R', 'parent', 'right')).toBeNull();
		expect(navigate(f, 'missing', 'parent', 'right')).toBeNull();
	});
	it('skips hidden children', () => {
		expect(navigate(f, 'A', 'child', 'right', new Set(['C']))).toBeNull();
	});
});

describe('collapse', () => {
	it('hides the cards under a collapsed card, not the card itself', () => {
		const data = sample();
		const set = toggleCollapsed(buildForest(data), [], 'A');
		expect(set).toEqual(['A']);
		const h = hiddenBy(data, set);
		expect([...h.nodes]).toEqual(['C']);
		expect(h.nodes.has('A')).toBe(false);
		expect([...h.edges]).toEqual(['A-C']);
	});

	it('shows all children again after expand', () => {
		const data = sample();
		const f = buildForest(data);
		const set = toggleCollapsed(f, toggleCollapsed(f, [], 'R'), 'R');
		expect(set).toEqual([]);
		const h = hiddenBy(data, set);
		expect(h.nodes.size).toBe(0);
		expect(h.edges.size).toBe(0);
	});

	it('hides a whole branch and never collapses a leaf', () => {
		const data = sample();
		expect([...hiddenBy(data, ['R']).nodes].sort()).toEqual(['A', 'B', 'C']);
		expect(toggleCollapsed(buildForest(data), [], 'C')).toEqual([]);
		expect(pruneCollapsed(data, ['A', 'C', 'gone', 'A'])).toEqual(['A']);
	});
});

describe('keyAction', () => {
	const base: KeyState = { key: 'Tab', mod: false, alt: false, shift: false, inCanvas: true, editing: false, selected: 1, enabled: true };
	it('maps Tab, Enter and Alt arrows', () => {
		expect(keyAction(base)).toBe('child');
		expect(keyAction({ ...base, key: 'Enter' })).toBe('sibling');
		expect(keyAction({ ...base, key: 'ArrowLeft', alt: true })).toBe('parent');
		expect(keyAction({ ...base, key: 'ArrowRight', alt: true })).toBe('child-select');
		expect(keyAction({ ...base, key: 'ArrowDown', alt: true })).toBe('next');
		expect(keyAction({ ...base, key: 'ArrowUp', alt: true })).toBe('previous');
	});
	it('does nothing for Tab or Enter in edit mode', () => {
		expect(keyAction({ ...base, editing: true })).toBeNull();
		expect(keyAction({ ...base, key: 'Enter', editing: true })).toBeNull();
		expect(keyAction({ ...base, key: 'ArrowLeft', alt: true, editing: true })).toBeNull();
	});
	it('ends the edit and adds a sibling on Mod+Enter in edit mode', () => {
		expect(keyAction({ ...base, key: 'Enter', mod: true, editing: true })).toBe('finish-and-sibling');
	});
	it('does nothing outside a canvas, with no or many selected cards, or when off', () => {
		expect(keyAction({ ...base, inCanvas: false })).toBeNull();
		expect(keyAction({ ...base, selected: 0 })).toBeNull();
		expect(keyAction({ ...base, selected: 2 })).toBeNull();
		expect(keyAction({ ...base, enabled: false })).toBeNull();
		expect(keyAction({ ...base, shift: true })).toBeNull();
		expect(keyAction({ ...base, mod: true })).toBeNull();
	});
});

describe('randomId', () => {
	it('gives a 16 character hex id that is not taken', () => {
		const id = randomId(new Set());
		expect(id).toMatch(/^[0-9a-f]{16}$/);
	});
});

describe('edges in data', () => {
	it('keeps unknown fields', () => {
		const data = { nodes: [node('R', 0, 0, { custom: 1 })], edges: [] as ReturnType<typeof edge>[], extra: true };
		const res = addChild(data, 'R', o)!;
		expect(res.data.extra).toBe(true);
		expect(res.data.nodes[0]!.custom).toBe(1);
	});
});

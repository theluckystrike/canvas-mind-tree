import { describe, expect, it } from 'vitest';
import { buildForest, cleanData, depthOf, nodeLabel, orderedChildren, rootOf, subtree } from '../src/tree';
import { edge, node, sample } from './fixtures';

describe('buildForest', () => {
	it('takes the fromNode of an edge as the parent', () => {
		const f = buildForest({ nodes: [node('P'), node('K')], edges: [edge('P', 'K')] });
		expect(f.parent.get('K')).toBe('P');
		expect(f.parent.has('P')).toBe(false);
		expect(f.roots).toEqual(['P']);
		expect(f.children.get('P')).toEqual(['K']);
	});

	it('stops on a cycle and keeps a root', () => {
		const f = buildForest({ nodes: [node('A'), node('B')], edges: [edge('A', 'B'), edge('B', 'A')] });
		expect(f.roots).toEqual(['A']);
		expect(f.parent.get('B')).toBe('A');
		expect(f.parent.has('A')).toBe(false);
		expect(subtree(f, 'A')).toEqual(['A', 'B']);
	});

	it('stops on a longer cycle and a self edge', () => {
		const f = buildForest({ nodes: [node('A'), node('B'), node('C')], edges: [edge('A', 'B'), edge('B', 'C'), edge('C', 'A'), edge('C', 'C')] });
		expect(f.roots).toEqual(['A']);
		expect(rootOf(f, 'C')).toBe('A');
		expect(depthOf(f, 'C')).toBe(2);
	});

	it('skips group nodes and their edges', () => {
		const f = buildForest({ nodes: [node('G', 0, 0, { type: 'group', width: 900, height: 900 }), node('A'), node('B')], edges: [edge('G', 'A'), edge('A', 'B')] });
		expect(f.nodes.has('G')).toBe(false);
		expect(f.parent.has('A')).toBe(false);
		expect(f.roots).toEqual(['A']);
	});

	it('keeps the first parent of a card with two parents', () => {
		const f = buildForest({ nodes: [node('A'), node('B'), node('C')], edges: [edge('A', 'C'), edge('B', 'C')] });
		expect(f.parent.get('C')).toBe('A');
		expect(f.roots.sort()).toEqual(['A', 'B']);
	});

	it('orders children along the cross axis', () => {
		const f = buildForest({ nodes: [node('R'), node('X', 200, 100), node('Y', 200, -100)], edges: [edge('R', 'X'), edge('R', 'Y')] });
		expect(orderedChildren(f, 'R', 'y')).toEqual(['Y', 'X']);
	});

	it('reads broken data with no crash', () => {
		expect(cleanData(null)).toEqual({ nodes: [], edges: [] });
		expect(cleanData({ nodes: [{ id: 1 }, node('A')], edges: [{ id: 'e' }] }).nodes.map((n) => n.id)).toEqual(['A']);
	});

	it('gives subtree parents first', () => {
		expect(subtree(buildForest(sample()), 'R')).toEqual(['R', 'A', 'C', 'B']);
	});

	it('labels cards', () => {
		expect(nodeLabel(node('a', 0, 0, { text: '\n# Big idea\nmore' }))).toBe('Big idea');
		expect(nodeLabel(node('a', 0, 0, { type: 'file', file: 'Notes/Plan.md' }))).toBe('[[Notes/Plan]]');
		expect(nodeLabel(node('a', 0, 0, { type: 'link', url: 'https://a.com' }))).toBe('https://a.com');
	});

	it('handles null, primitive, BOM, CRLF, Windows paths, and NaN coordinates safely', () => {
		expect(cleanData('not-an-object')).toEqual({ nodes: [], edges: [] });
		expect(cleanData([1, 2, 3])).toEqual({ nodes: [], edges: [] });
		expect(buildForest(null as unknown as { nodes: []; edges: [] }).roots).toEqual([]);
		expect(nodeLabel(null as unknown as ReturnType<typeof node>)).toBe('');
		expect(nodeLabel(node('a', 0, 0, { text: '\uFEFF# BOM title\r\nsecond' }))).toBe('BOM title');
		expect(nodeLabel(node('a', 0, 0, { type: 'file', file: 'Notes\\Sub\\Plan.MD' }))).toBe('[[Notes/Sub/Plan]]');
		const f = buildForest({
			nodes: [node('R'), node('NaNCard', 0, Number.NaN), node('ValidCard', 0, 100)],
			edges: [edge('R', 'NaNCard'), edge('R', 'ValidCard')],
		});
		expect(orderedChildren(f, 'R', 'y')).toEqual(['NaNCard', 'ValidCard']);
	});
});

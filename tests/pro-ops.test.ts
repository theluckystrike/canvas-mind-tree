import { describe, expect, it } from 'vitest';
import { branchFileName, branchOutline, depthColors, outlineItems, outlineTree, splitBranch } from '../src/pro-ops';
import { buildForest } from '../src/tree';
import { node, noOverlap, sample, seqId } from './fixtures';

describe('Pro operations', () => {
	it('colours a tree by depth and leaves other cards', () => {
		const data = sample();
		data.nodes.push(node('Z', 900, 900, { color: '#123456' }));
		const out = depthColors(data, 'R');
		expect(out.nodes.map((n) => n.color)).toEqual(['1', '2', '2', '3', '#123456']);
	});

	it('exports a branch as an outline', () => {
		expect(branchOutline(sample(), 'R')).toBe('- R\n  - A\n    - C\n  - B\n');
		expect(branchOutline(sample(), 'A')).toBe('- A\n  - C\n');
	});

	it('reads headings and lists, not code or front matter', () => {
		const md = '---\ntags: x\n---\n# One\n- a\n  - b\n```\n# no\n```\n## Two\n1. c\n';
		expect(outlineItems(md)).toEqual([
			{ text: 'One', level: 1 },
			{ text: 'a', level: 2 },
			{ text: 'b', level: 3 },
			{ text: 'Two', level: 2 },
			{ text: 'c', level: 3 },
		]);
	});

	it('builds a tree from a note with no overlap', () => {
		const res = outlineTree(sample(), 'Plan', '# One\n- a\n# Two\n', 'right', { h: 80, v: 30 }, seqId);
		const f = buildForest(res.data);
		expect(f.children.get(res.root)).toHaveLength(2);
		expect(noOverlap(res.data)).toBe(true);
		const left = outlineTree(sample(), 'Plan', '# One\n- a\n', 'left', { h: 80, v: 30 }, seqId);
		expect(noOverlap(left.data)).toBe(true);
	});

	it('splits a branch and leaves a link card', () => {
		const s = splitBranch(sample(), 'A', 'Branch.canvas', () => 'L')!;
		expect(s.link).toBe('L');
		expect(s.moved.nodes.map((n) => n.id)).toEqual(['A', 'C']);
		expect(s.moved.nodes[0]).toMatchObject({ x: 0, y: 0 });
		expect(s.moved.edges.map((e) => e.id)).toEqual(['A-C']);
		expect(s.kept.nodes.map((n) => n.id)).toEqual(['R', 'L', 'B']);
		expect(s.kept.nodes[1]).toMatchObject({ type: 'file', file: 'Branch.canvas' });
		expect(s.kept.nodes[1]!.text).toBeUndefined();
		expect(s.kept.edges.map((e) => [e.id, e.fromNode, e.toNode])).toEqual([
			['R-A', 'R', 'L'],
			['R-B', 'R', 'B'],
		]);
	});

	it('makes a safe file name', () => {
		expect(branchFileName('[[a/b]]: c?')).toBe('a b c.canvas');
		expect(branchFileName('')).toBe('Branch.canvas');
		expect(branchFileName(null as unknown as string)).toBe('Branch.canvas');
		expect(branchFileName('\uFEFFCON')).toBe('_CON.canvas');
		expect(branchFileName('trailing...  ')).toBe('trailing.canvas');
	});

	it('handles BOM, CRLF, null markdown, and empty theme safely', () => {
		expect(outlineItems(null as unknown as string)).toEqual([]);
		expect(outlineItems('')).toEqual([]);
		const md = '\uFEFF---\r\ntags: a\r\n---\r\n# Heading\r\n- item\r\n';
		expect(outlineItems(md)).toEqual([
			{ text: 'Heading', level: 1 },
			{ text: 'item', level: 2 },
		]);
		const data = sample();
		expect(depthColors(data, 'R', null as unknown as string[])).toBe(data);
	});
});

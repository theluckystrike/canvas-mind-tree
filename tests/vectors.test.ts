import { describe, expect, it } from 'vitest';
import vectors from './vectors/canvas-mind-tree.json';
import { copyColor, keyAction, sides } from '../src/ops';

const fns: Record<string, (...args: never[]) => unknown> = { keyAction, copyColor, sides };

describe('golden vectors (packages/spec/vectors/canvas-mind-tree.json)', () => {
	it('has cases', () => {
		expect(vectors.cases.length).toBeGreaterThanOrEqual(8);
	});
	for (const c of vectors.cases) {
		it(c.name, () => {
			const fn = fns[c.fn];
			expect(fn).toBeTypeOf('function');
			expect(fn!(...(c.args as never[]))).toEqual(c.expected);
		});
	}
});

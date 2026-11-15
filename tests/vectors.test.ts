import { describe, expect, it } from 'vitest';
import vectors from './vectors/paste-link-titles.json';
import { decidePaste, findBareUrls, hostLabel, inCode, isSkipped, markdownLink, splitUrls } from '../src/links';
import { isBotWall, parsePage } from '../src/title';

const bareUrls = (doc: string) => findBareUrls(doc).map((u) => u.url);
const fns: Record<string, (...args: never[]) => unknown> = { decidePaste, splitUrls, inCode, isSkipped, hostLabel, markdownLink, parsePage, isBotWall, bareUrls };

describe('golden vectors (packages/spec/vectors/paste-link-titles.json)', () => {
	it('covers the Free items with cases', () => {
		for (const n of ['1', '2', '3', '4', '5', '6', '7', '9', '10']) expect(vectors.cases.some((c) => c.name.startsWith(`${n} `))).toBe(true);
		expect(vectors.cases.length).toBeGreaterThanOrEqual(20);
	});
	for (const c of vectors.cases) {
		it(c.name, () => {
			const fn = fns[c.fn];
			expect(fn).toBeTypeOf('function');
			expect(fn!(...(c.args as never[]))).toEqual(c.expected);
		});
	}
});

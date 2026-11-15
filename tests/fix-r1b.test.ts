import { describe, expect, it } from 'vitest';
import { decidePaste, escapeLinkText, inFrontMatter, isSkipped, markdownLink, splitUrls, urlsOf, type PasteInput } from '../src/links';
import { parsePage } from '../src/title';
import { DEFAULT_SKIP_LIST } from '../src/settings';

const base: PasteInput = { text: 'https://a.com/x', hasSelection: false, plain: false, inCode: false, inFrontMatter: false, enabled: true, skipList: DEFAULT_SKIP_LIST };

describe('D1 front matter', () => {
	const doc = '---\nsource: \ntags: a\n---\nbody ';
	it('finds offsets inside front matter', () => {
		expect(inFrontMatter(doc, doc.indexOf('source: ') + 8)).toBe(true);
		expect(inFrontMatter(doc, doc.length)).toBe(false);
		expect(inFrontMatter('text\n---\na: 1\n---\n', 12)).toBe(false);
		expect(inFrontMatter('---\na: ', 7)).toBe(true);
	});
	it('makes a paste in front matter a normal paste', () => {
		expect(decidePaste({ ...base, inFrontMatter: true })).toEqual({ action: 'default', reason: 'frontmatter' });
	});
});

describe('D2 pipe in link text', () => {
	it('escapes a pipe so a table row stays whole', () => {
		expect(markdownLink('Foo | Bar', 'https://a.com/x')).toBe('[Foo \\| Bar](https://a.com/x)');
	});
});

describe('D3 angle brackets in link text', () => {
	it('escapes < and > so a title never becomes HTML', () => {
		expect(escapeLinkText('Vec<T> and <img src=x>')).toBe('Vec\\<T\\> and \\<img src=x\\>');
		const t = parsePage('<title>Vec&lt;T&gt; [x]</title>').title;
		expect(markdownLink(t, 'https://a.com')).toBe('[Vec\\<T\\> \\[x\\]](https://a.com)');
	});
});

describe('D5 trailing punctuation in a paste', () => {
	it('keeps the full stop out of the URL', () => {
		const p = splitUrls('https://a.com/page.')!;
		expect(urlsOf(p)).toEqual(['https://a.com/page']);
		expect(p).toEqual([{ url: 'https://a.com/page' }, { sep: '.' }]);
		expect(urlsOf(splitUrls('https://en.wikipedia.org/wiki/A_(b)')!)).toEqual(['https://en.wikipedia.org/wiki/A_(b)']);
	});
});

describe('D6 private hosts', () => {
	it('skips private, link-local and single-label hosts with any list', () => {
		for (const u of ['http://172.16.0.5/', 'http://172.31.9.9/', 'http://169.254.169.254/latest/meta-data/', 'http://[fd00::1]/', 'http://[fe80::1]/', 'http://router/', 'http://127.1/']) expect(isSkipped(u, ''), u).toBe(true);
		for (const u of ['https://172.32.0.1/', 'https://fdroid.org/', 'https://example.com/']) expect(isSkipped(u, ''), u).toBe(false);
	});
});

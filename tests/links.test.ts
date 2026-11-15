import { describe, expect, it } from 'vitest';
import { decidePaste, escapeLinkText, findBareUrls, findStaleLinks, hostLabel, inCode, inCodeFence, inInlineCode, isSkipped, isUrl, linkTarget, locateUrl, markdownLink, splitUrls, trimUrl, urlAt, urlsOf, type PasteInput } from '../src/links';
import { DEFAULT_SKIP_LIST } from '../src/settings';

const base: PasteInput = { text: '', hasSelection: false, plain: false, inCode: false, inFrontMatter: false, enabled: true, skipList: DEFAULT_SKIP_LIST };

describe('URL detection', () => {
	it('accepts http and https URLs with a host', () => {
		expect(isUrl('https://example.com')).toBe(true);
		expect(isUrl('http://example.com/a?b=1#c')).toBe(true);
		expect(isUrl('https://en.wikipedia.org/wiki/Foo_(bar)')).toBe(true);
	});
	it('refuses other text and schemes', () => {
		for (const s of ['example.com', 'ftp://example.com', 'https://', 'see https://a.com', 'mailto:a@b.c', 'javascript:alert(1)', '']) expect(isUrl(s)).toBe(false);
	});
	it('splits one URL with no separators', () => {
		expect(splitUrls('https://a.com')).toEqual([{ url: 'https://a.com' }]);
	});
	it('keeps leading and trailing white space', () => {
		expect(splitUrls(' https://a.com\n')).toEqual([{ sep: ' ' }, { url: 'https://a.com' }, { sep: '\n' }]);
	});
	it('returns null for mixed text', () => {
		expect(splitUrls('look at https://a.com')).toBeNull();
		expect(splitUrls('https://a.com and more')).toBeNull();
		expect(splitUrls('   ')).toBeNull();
	});
});

describe('multi-URL paste', () => {
	it('splits URLs on lines', () => {
		const p = splitUrls('https://a.com\nhttps://b.org/x\nhttps://c.net');
		expect(p && urlsOf(p)).toEqual(['https://a.com', 'https://b.org/x', 'https://c.net']);
	});
	it('splits two URLs on one line', () => {
		const p = splitUrls('https://a.com https://b.org');
		expect(p).toEqual([{ url: 'https://a.com' }, { sep: ' ' }, { url: 'https://b.org' }]);
	});
	it('fetches each distinct URL one time', () => {
		const d = decidePaste({ ...base, text: 'https://a.com https://a.com\nhttps://b.org' });
		expect(d.action).toBe('links');
		if (d.action === 'links') expect(d.fetch).toEqual(['https://a.com', 'https://b.org']);
	});
});

describe('code fence and inline code', () => {
	const doc = 'text\n```js\nconst a = 1;\n\n```\nafter `code` end\n~~~~\nx\n~~~\nstill\n~~~~\nout';
	it('finds offsets inside a fence', () => {
		expect(inCodeFence(doc, doc.indexOf('const'))).toBe(true);
		expect(inCodeFence(doc, doc.indexOf('\n\n```') + 1)).toBe(true);
	});
	it('finds offsets outside a fence', () => {
		expect(inCodeFence(doc, 0)).toBe(false);
		expect(inCodeFence(doc, doc.indexOf('after'))).toBe(false);
		expect(inCodeFence(doc, doc.indexOf('out'))).toBe(false);
	});
	it('needs a closing fence of the same character and length', () => {
		expect(inCodeFence(doc, doc.indexOf('still'))).toBe(true);
	});
	it('treats an unclosed fence as code to the end', () => {
		const d = 'a\n```\nb';
		expect(inCodeFence(d, d.length)).toBe(true);
	});
	it('treats the info string of an opening fence as code', () => {
		const d = '```';
		expect(inCodeFence(d, 3)).toBe(true);
	});
	it('finds inline code', () => {
		const line = 'a `b c` d ``e ` f`` g';
		expect(inInlineCode(line, line.indexOf('b'))).toBe(true);
		expect(inInlineCode(line, line.indexOf('c') + 1)).toBe(true);
		expect(inInlineCode(line, line.indexOf('d'))).toBe(false);
		expect(inInlineCode(line, line.indexOf('f'))).toBe(true);
		expect(inInlineCode(line, line.indexOf('g'))).toBe(false);
		expect(inInlineCode(line, 0)).toBe(false);
	});
	it('ignores a single backtick with no close', () => {
		expect(inInlineCode('a ` b', 4)).toBe(false);
	});
	it('combines both checks', () => {
		expect(inCode(doc, doc.indexOf('code'))).toBe(true);
		expect(inCode(doc, doc.indexOf('end'))).toBe(false);
	});
	it('makes a paste in code a normal paste', () => {
		expect(decidePaste({ ...base, text: 'https://a.com', inCode: true })).toEqual({ action: 'default', reason: 'code' });
	});
});

describe('paste decisions', () => {
	it('leaves a paste over a selection to Obsidian', () => {
		expect(decidePaste({ ...base, text: 'https://a.com', hasSelection: true })).toEqual({ action: 'default', reason: 'selection' });
	});
	it('leaves a plain paste alone', () => {
		expect(decidePaste({ ...base, text: 'https://a.com', plain: true })).toEqual({ action: 'default', reason: 'plain' });
	});
	it('does nothing when off', () => {
		expect(decidePaste({ ...base, text: 'https://a.com', enabled: false })).toEqual({ action: 'default', reason: 'off' });
	});
	it('does nothing for normal text', () => {
		expect(decidePaste({ ...base, text: 'hello' })).toEqual({ action: 'default', reason: 'not-url' });
	});
	it('does nothing when every URL is skipped', () => {
		expect(decidePaste({ ...base, text: 'http://localhost:3000/x' })).toEqual({ action: 'default', reason: 'skipped' });
	});
	it('fetches only the URLs that are not skipped', () => {
		const d = decidePaste({ ...base, text: 'http://localhost/x https://a.com' });
		expect(d.action === 'links' && d.fetch).toEqual(['https://a.com']);
	});
	it('makes links for a plain URL paste', () => {
		const d = decidePaste({ ...base, text: 'https://a.com' });
		expect(d).toEqual({ action: 'links', parts: [{ url: 'https://a.com' }], fetch: ['https://a.com'] });
	});
});

describe('skip list', () => {
	it('matches hosts, suffixes and address starts', () => {
		expect(isSkipped('http://localhost:8080/', DEFAULT_SKIP_LIST)).toBe(true);
		expect(isSkipped('http://printer.local/', DEFAULT_SKIP_LIST)).toBe(true);
		expect(isSkipped('http://wiki.corp.internal/a', DEFAULT_SKIP_LIST)).toBe(true);
		expect(isSkipped('http://192.168.1.4/', DEFAULT_SKIP_LIST)).toBe(true);
		expect(isSkipped('http://10.0.0.2/', DEFAULT_SKIP_LIST)).toBe(true);
		expect(isSkipped('http://[::1]:3000/', DEFAULT_SKIP_LIST)).toBe(true);
	});
	it('does not match other hosts', () => {
		expect(isSkipped('https://example.com', DEFAULT_SKIP_LIST)).toBe(false);
		expect(isSkipped('https://notlocal.com', DEFAULT_SKIP_LIST)).toBe(false);
		expect(isSkipped('https://110.1.2.3', DEFAULT_SKIP_LIST)).toBe(false);
	});
	it('reads comma lists and comments', () => {
		expect(isSkipped('https://intra.example.com', '# mine\nexample.org, *.example.com')).toBe(true);
		expect(isSkipped('https://example.com', '*.example.com')).toBe(true);
		expect(isSkipped('https://example.net', '# example.net')).toBe(false);
	});
});

describe('link text', () => {
	it('escapes brackets and backslashes', () => {
		expect(escapeLinkText('a [b] \\ c')).toBe('a \\[b\\] \\\\ c');
		expect(markdownLink('T [1]', 'https://a.com')).toBe('[T \\[1\\]](https://a.com)');
	});
	it('keeps balanced parentheses and wraps others', () => {
		expect(linkTarget('https://en.wikipedia.org/wiki/A_(b)')).toBe('https://en.wikipedia.org/wiki/A_(b)');
		expect(linkTarget('https://a.com/x)y')).toBe('<https://a.com/x)y>');
		expect(linkTarget('https://a.com/(x')).toBe('<https://a.com/(x>');
	});
	it('gives the host without www', () => {
		expect(hostLabel('https://www.example.com/a')).toBe('example.com');
		expect(hostLabel('http://sub.example.com:8080')).toBe('sub.example.com');
	});
});

describe('bare URLs in a note', () => {
	const doc = [
		'---',
		'source: https://fm.example.com',
		'---',
		'See https://a.com. And (https://b.org/x).',
		'[https://c.com](https://c.com) and [x](https://d.com) <https://e.com>',
		'`https://f.com` and',
		'```',
		'https://g.com',
		'```',
		'[1]: https://h.com',
		'https://en.wikipedia.org/wiki/A_(b), end',
	].join('\n');
	it('finds only the bare ones', () => {
		expect(findBareUrls(doc).map((u) => u.url)).toEqual(['https://a.com', 'https://b.org/x', 'https://en.wikipedia.org/wiki/A_(b)']);
	});
	it('gives exact offsets', () => {
		for (const u of findBareUrls(doc)) expect(doc.slice(u.from, u.to)).toBe(u.url);
	});
	it('trims sentence punctuation', () => {
		expect(trimUrl('https://a.com.')).toBe('https://a.com');
		expect(trimUrl('https://a.com/x).')).toBe('https://a.com/x');
		expect(trimUrl('https://a.com/A_(b))')).toBe('https://a.com/A_(b)');
	});
	it('finds the URL under the cursor', () => {
		const line = 'go to https://a.com/x now';
		expect(urlAt(line, 10)?.url).toBe('https://a.com/x');
		expect(urlAt(line, 2)).toBeNull();
		expect(urlAt('[t](https://a.com)', 6)).toBeNull();
	});
	it('finds links whose text is the URL or the host', () => {
		const d = '[https://a.com/x](https://a.com/x) [a.com](https://www.a.com/y) [Real](https://b.com) `[b.com](https://b.com)`';
		expect(findStaleLinks(d).map((h) => h.url)).toEqual(['https://a.com/x', 'https://www.a.com/y']);
	});
});

describe('locating a URL after the fetch', () => {
	it('uses the expected offset when it still fits', () => {
		expect(locateUrl('x https://a.com y', 'https://a.com', 2)).toBe(2);
	});
	it('finds the nearest copy when text moved', () => {
		const doc = 'new text https://a.com and https://a.com';
		expect(locateUrl(doc, 'https://a.com', 30)).toBe(doc.lastIndexOf('https://a.com'));
		expect(locateUrl(doc, 'https://a.com', 2)).toBe(9);
	});
	it('returns null when the URL is gone or already a link', () => {
		expect(locateUrl('nothing here', 'https://a.com', 0)).toBeNull();
		expect(locateUrl('[t](https://a.com)', 'https://a.com', 4)).toBeNull();
		expect(locateUrl('https://a.com/longer', 'https://a.com', 0)).toBeNull();
	});
});

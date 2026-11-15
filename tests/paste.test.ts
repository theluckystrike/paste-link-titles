import { describe, expect, it } from 'vitest';
import { splitUrls } from '../src/links';
import { applyRules, fillTemplate, formatLink, nextRefNumber, pageProperties, parseRules, type LinkValues } from '../src/format';
import { applyChanges, bareUrlChanges, lookup, mapLimit, pasteChanges, placeUrls, refreshChanges, type LinkOptions, type Lookup } from '../src/paste';
import type { Requester } from '../src/title';

const free: LinkOptions = { pro: false, rules: [], style: 'inline', template: '', timeoutMs: 5000, skipList: '' };
const titles: Record<string, string> = { 'https://a.com': 'Alpha', 'https://b.org/x': 'Beta &amp; Co', 'https://www.youtube.com/watch?v=1': 'Song - YouTube' };
const req: Requester = async (url) => (url in titles ? { status: 200, contentType: 'text/html', text: `<title>${titles[url]}</title>` } : { status: 404, contentType: 'text/html', text: '' });

async function found(urls: string[], o: LinkOptions): Promise<Map<string, Lookup>> {
	const list = await Promise.all(urls.map((u) => lookup(u, req, o)));
	return new Map(list.map((l) => [l.url, l]));
}

const v = (over: Partial<LinkValues> = {}): LinkValues => ({ title: 'T', url: 'https://a.com', site: 'Site', description: 'Desc', date: '2026-11-11', ...over });

describe('paste flow', () => {
	it('places each URL of a paste', () => {
		const parts = splitUrls('https://a.com https://b.org/x\nhttps://c.net')!;
		expect(placeUrls(parts, 10)).toEqual([
			{ url: 'https://a.com', at: 10 },
			{ url: 'https://b.org/x', at: 24 },
			{ url: 'https://c.net', at: 40 },
		]);
	});
	it('turns two URLs on one line into two links', async () => {
		const doc = 'x https://a.com https://b.org/x y';
		const placed = placeUrls(splitUrls('https://a.com https://b.org/x')!, 2);
		const out = applyChanges(doc, pasteChanges(doc, placed, await found(['https://a.com', 'https://b.org/x'], free), free));
		expect(out).toBe('x [Alpha](https://a.com) [Beta & Co](https://b.org/x) y');
	});
	it('uses the host for a 404 page', async () => {
		const doc = 'https://nope.example.com/gone';
		const out = applyChanges(doc, pasteChanges(doc, [{ url: doc, at: 0 }], await found([doc], free), free));
		expect(out).toBe('[nope.example.com](https://nope.example.com/gone)');
	});
	it('leaves a URL that the user removed while the title loaded', async () => {
		const placed = [{ url: 'https://a.com', at: 0 }];
		expect(pasteChanges('other text', placed, await found(['https://a.com'], free), free)).toEqual([]);
	});
	it('changes the same URL two times when it was pasted two times', async () => {
		const doc = 'https://a.com\nhttps://a.com';
		const placed = placeUrls(splitUrls(doc)!, 0);
		expect(applyChanges(doc, pasteChanges(doc, placed, await found(['https://a.com'], free), free))).toBe('[Alpha](https://a.com)\n[Alpha](https://a.com)');
	});
	it('changes all bare URLs of a note and leaves links and code', async () => {
		const doc = 'a https://a.com\n`https://b.org/x`\n[k](https://b.org/x)';
		const out = applyChanges(doc, bareUrlChanges(doc, await found(['https://a.com'], free), free));
		expect(out).toBe('a [Alpha](https://a.com)\n`https://b.org/x`\n[k](https://b.org/x)');
	});
	it('runs at most the limit of calls at the same time', async () => {
		let now = 0;
		let peak = 0;
		const out = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
			peak = Math.max(peak, ++now);
			await new Promise((r) => setTimeout(r, 5));
			now--;
			return n * 2;
		});
		expect(out).toEqual([2, 4, 6, 8, 10, 12, 14]);
		expect(peak).toBe(3);
	});
});

describe('Pro gating of rules and formats', () => {
	const rules = parseRules('youtube.com | \\s-\\sYouTube$ |\n* | ^Song | Track').rules;
	it('applies title rules only with Pro', async () => {
		const url = 'https://www.youtube.com/watch?v=1';
		expect((await lookup(url, req, { ...free, rules })).values.title).toBe('Song - YouTube');
		expect((await lookup(url, req, { ...free, pro: true, rules })).values.title).toBe('Track');
	});
	it('does not apply rules to a fallback host name', async () => {
		const l = await lookup('https://nope.example.com', req, { ...free, pro: true, rules: parseRules('* | nope | yes').rules });
		expect(l.values.title).toBe('nope.example.com');
	});
	it('gives free users the inline link for each style', () => {
		for (const style of ['reference', 'description', 'custom'] as const) expect(formatLink(v(), style, '{title} at {url}', false, 1)).toEqual({ inline: '[T](https://a.com)', footer: null });
	});
	it('makes reference links with Pro', () => {
		expect(formatLink(v(), 'reference', '', true, 3)).toEqual({ inline: '[T][3]', footer: '[3]: https://a.com' });
	});
	it('adds the description line with Pro', () => {
		expect(formatLink(v(), 'description', '', true, 1).inline).toBe('[T](https://a.com)\nDesc');
		expect(formatLink(v({ description: '' }), 'description', '', true, 1).inline).toBe('[T](https://a.com)');
	});
	it('fills a custom format with Pro', () => {
		expect(formatLink(v(), 'custom', '{site}: [{title}]({url}) {date}\\n', true, 1).inline).toBe('Site: [T](https://a.com) 2026-11-11\n');
		expect(formatLink(v(), 'custom', '  ', true, 1).inline).toBe('[T](https://a.com)');
		expect(fillTemplate('{nope} {title}', v({ title: 'a[b]' }))).toBe('{nope} a\\[b\\]');
	});
	it('numbers reference links after the existing ones', async () => {
		const doc = 'https://a.com\n\n[4]: https://z.com';
		expect(nextRefNumber(doc)).toBe(5);
		const o: LinkOptions = { ...free, pro: true, style: 'reference' };
		const out = applyChanges(doc, pasteChanges(doc, [{ url: 'https://a.com', at: 0 }], await found(['https://a.com'], o), o));
		expect(out).toBe('[Alpha][5]\n\n[4]: https://z.com\n[5]: https://a.com\n');
	});
	it('reports bad rule lines', () => {
		expect(parseRules('a.com | (\nno pipe\n# c\n\nb.com | x | y | z').errors).toEqual([1, 2]);
		expect(parseRules('b.com | x | y | z').rules[0]!.replace).toBe('y | z');
	});
	it('ignores a rule that would empty the title', () => {
		expect(applyRules('Only', 'https://a.com', parseRules('a.com | .* |').rules)).toBe('Only');
	});
	it('matches rule hosts and subdomains only', () => {
		const r = parseRules('a.com | x | y').rules;
		expect(applyRules('x', 'https://sub.a.com', r)).toBe('y');
		expect(applyRules('x', 'https://notA.com', r)).toBe('x');
	});
	it('refreshes stale links only when the page gives a real title', async () => {
		const doc = '[a.com](https://a.com) [nope.example.com](https://nope.example.com)';
		const out = applyChanges(doc, refreshChanges(doc, await found(['https://a.com', 'https://nope.example.com'], free), free));
		expect(out).toBe('[Alpha](https://a.com) [nope.example.com](https://nope.example.com)');
	});
	it('writes page properties without empty values', () => {
		expect(pageProperties(v({ site: '' }))).toEqual({ source: 'https://a.com', title: 'T', description: 'Desc' });
	});
});

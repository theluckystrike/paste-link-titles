// P1 s1112a. Obsidian requestUrl follows redirects and gives no final URL (obsidian.d.ts RequestUrlResponse has
// status, headers, arrayBuffer, json and text only). A page that names a skip-list or private host as its own address
// must give no title, site or description.
import { describe, expect, it } from 'vitest';
import { fetchTitle, pointsToSkipped, refreshTarget, selfUrls, type Requester } from '../src/title';
import { lookup, type LinkOptions } from '../src/paste';
import { DEFAULT_SKIP_LIST } from '../src/settings';
import { isSkipped } from '../src/links';

const skip = `${DEFAULT_SKIP_LIST}\nwiki.corp.example.com\n*.corp.example.org`;
const html = (head: string) => `<html><head>${head}<title>Secret roadmap</title><meta property="og:site_name" content="Intranet"><meta name="description" content="Q4 plan"></head><body></body></html>`;
const ok = (text: string): Requester => async () => ({ status: 200, contentType: 'text/html', text });
const o: LinkOptions = { pro: false, rules: [], style: 'inline', template: '', timeoutMs: 5000, skipList: skip };

describe('self addresses of a page', () => {
	it('reads canonical, og:url, twitter:url, base href and a meta refresh', () => {
		const h = html(
			'<link rel="canonical" href="https://c.com/1"><meta property="og:url" content="https://o.com/2"><meta name="twitter:url" content="https://t.com/3"><base href="https://b.com/"><meta http-equiv="refresh" content="0; url=https://r.com/4">',
		);
		expect(selfUrls(h, 'https://a.com/x')).toEqual(['https://c.com/1', 'https://o.com/2', 'https://t.com/3', 'https://b.com/', 'https://r.com/4']);
	});
	it('resolves a relative value against the pasted URL and drops values that are not http', () => {
		expect(selfUrls(html('<link rel="canonical" href="/p"><base href="javascript:void(0)"><link rel="canonical" href="http://[bad">'), 'https://a.com/x')).toEqual(['https://a.com/p']);
	});
	it('ignores comments and reads the body too (R1A M1)', () => {
		expect(selfUrls('<head><!-- <link rel="canonical" href="http://10.0.0.1/"> --></head><body><link rel="canonical" href="http://10.0.0.2/"></body>', 'https://a.com')).toEqual(['http://10.0.0.2/']);
	});
	it('decodes character references in a value', () => {
		expect(selfUrls('<link rel="canonical" href="http://wiki.corp.example.com/a?b=1&amp;c=2">', 'https://a.com')).toEqual(['http://wiki.corp.example.com/a?b=1&c=2']);
	});
});

describe('redirect to a skipped host', () => {
	const cases: [string, string][] = [
		['canonical to a skip-list host', '<link rel="canonical" href="https://wiki.corp.example.com/roadmap">'],
		['og:url to a skip-list suffix', '<meta property="og:url" content="https://jira.corp.example.org/x">'],
		['base href to a private address', '<base href="http://192.168.1.20/">'],
		['canonical to loopback', '<link rel="canonical" href="http://127.0.0.1:8080/">'],
		['og:url to a single-label host', '<meta property="og:url" content="http://intranet/home">'],
		['canonical with upper-case rel and host', '<LINK REL="Canonical" HREF="https://WIKI.CORP.EXAMPLE.COM/">'],
		['meta refresh to a .local host', '<meta http-equiv="Refresh" content="0;URL=\'http://nas.local/\'">'],
	];
	for (const [name, head] of cases) {
		it(`refuses the title for ${name}`, async () => {
			const r = await fetchTitle('https://short.example.net/abc', ok(html(head)), 5000, skip);
			expect(r).toEqual({ title: 'short.example.net', ok: false, page: null, reason: 'skipped-host' });
		});
	}
	it('keeps the title when the page names a public host, also another one', async () => {
		const r = await fetchTitle('https://youtu.be/abc', ok(html('<link rel="canonical" href="https://www.youtube.com/watch?v=abc">')), 5000, skip);
		expect(r).toMatchObject({ title: 'Secret roadmap', ok: true, reason: 'ok' });
	});
	it('uses the skip list of the options in a lookup, so the link gets no site or description', async () => {
		const l = await lookup('https://short.example.net/abc', ok(html('<link rel="canonical" href="https://wiki.corp.example.com/">')), o);
		expect(l.values).toMatchObject({ title: 'short.example.net', site: '', description: '' });
		expect(l.result.reason).toBe('skipped-host');
		const open = await lookup('https://short.example.net/abc', ok(html('<link rel="canonical" href="https://wiki.corp.example.com/">')), { ...o, skipList: '' });
		expect(open.result.ok).toBe(true);
	});
	it('refuses a private address even with an empty skip list', () => {
		expect(pointsToSkipped('<link rel="canonical" href="http://10.1.2.3/">', 'https://a.com', '')).toBe(true);
		expect(pointsToSkipped('<link rel="canonical" href="https://b.com/">', 'https://a.com', '')).toBe(false);
	});
});

describe('trailing dot in a host (probe found in s1112a P1)', () => {
	it('skips a host with a trailing dot, in a paste and in a self address', () => {
		expect(isSkipped('http://localhost./x', DEFAULT_SKIP_LIST)).toBe(true);
		expect(isSkipped('https://wiki.corp.example.com./x', skip)).toBe(true);
		expect(isSkipped('http://nas.local./', DEFAULT_SKIP_LIST)).toBe(true);
		expect(isSkipped('http://intranet./', '')).toBe(true);
		expect(isSkipped('https://example.com./', DEFAULT_SKIP_LIST)).toBe(false);
		expect(pointsToSkipped('<link rel="canonical" href="https://wiki.corp.example.com./r">', 'https://a.com', skip)).toBe(true);
	});
});

describe('meta refresh parse of the HTML standard (R1A D1)', () => {
	const forms: [string, string | null][] = [
		['0;url=http://127.0.0.1/', 'http://127.0.0.1/'],
		["0 ;  URL  =  'http://127.0.0.1/'", 'http://127.0.0.1/'],
		['0; http://127.0.0.1/', 'http://127.0.0.1/'],
		['0 http://127.0.0.1/', 'http://127.0.0.1/'],
		['0,url=http://127.0.0.1/', 'http://127.0.0.1/'],
		['0;\turl=http://127.0.0.1/', 'http://127.0.0.1/'],
		["0; url='http://127.0.0.1/a b'", 'http://127.0.0.1/a b'],
		['3.5; "http://10.0.0.1/"', 'http://10.0.0.1/'],
		['.5;url=http://10.0.0.1/', 'http://10.0.0.1/'],
		['  0;URL=http://10.0.0.1/', 'http://10.0.0.1/'],
		['5', null],
		['0;url=', null],
		['x; url=http://10.0.0.1/', null],
		['0x;url=http://10.0.0.1/', null],
	];
	for (const [content, want] of forms) it(`reads ${JSON.stringify(content)}`, () => expect(refreshTarget(content)).toBe(want));
	it('refuses the title for each R1A refresh probe', () => {
		for (const c of ['0;url=http://127.0.0.1/', "0 ;  URL  =  'http://127.0.0.1/'", '0; http://127.0.0.1/', '0,url=http://127.0.0.1/', '0;\turl=http://127.0.0.1/', "0; url='http://127.0.0.1/a b'"]) {
			expect(pointsToSkipped(`<head><meta http-equiv="refresh" content="${c}"></head>`, 'https://example.com/a', DEFAULT_SKIP_LIST), c).toBe(true);
		}
	});
});

describe('R1A self address probes', () => {
	const pub = 'https://example.com/a';
	const refuse: [string, string][] = [
		['head_in_script', '<head><script>var s="</head>"</script><link rel="canonical" href="http://127.0.0.1/"></head>'],
		['in_body', '<head><title>x</title></head><body><link rel="canonical" href="http://127.0.0.1/"></body>'],
		['dup_href', '<head><link rel="canonical" href="http://127.0.0.1/" href="https://example.com/"></head>'],
		['og_both', '<head><meta property="x" name="og:url" content="http://127.0.0.1/"></head>'],
		['og_itemprop', '<head><meta itemprop="url" content="http://127.0.0.1/"></head>'],
		['al_url', '<head><meta property="al:web:url" content="http://127.0.0.1/"></head>'],
		['oembed', '<head><link rel="alternate" type="application/json+oembed" href="http://127.0.0.1/oembed"></head>'],
		['gt_in_attr', '<head><meta property="og:url" title="a>b" content="http://127.0.0.1/"></head>'],
	];
	for (const [name, html] of refuse) it(`refuses ${name}`, () => expect(pointsToSkipped(html, pub, DEFAULT_SKIP_LIST)).toBe(true));
	it('keeps the first of two content attributes, as HTML does', () => {
		expect(selfUrls('<meta content="a>b" property="og:url" content="http://127.0.0.1/">', pub)).toEqual(['https://example.com/a%3Eb']);
	});
	it('keeps the title for a relative canonical, a known limit (R1A M4)', () => {
		expect(selfUrls('<head><link rel="canonical" href="/admin"></head>', pub)).toEqual(['https://example.com/admin']);
		expect(pointsToSkipped('<head><link rel="canonical" href="/admin"></head>', pub, DEFAULT_SKIP_LIST)).toBe(false);
	});
});

describe('more private addresses (R1A M2)', () => {
	it('skips IPv4-compatible, NAT64, site-local, benchmark, multicast and broadcast addresses', () => {
		for (const u of ['http://[::127.0.0.1]/', 'http://[64:ff9b::127.0.0.1]/', 'http://[fec0::1]/', 'http://198.18.0.1/', 'http://198.19.255.1/', 'http://224.0.0.1/', 'http://255.255.255.255/', 'http://localhost.localdomain/', 'http://app.localhost/']) {
			expect(isSkipped(u, ''), u).toBe(true);
		}
		for (const u of ['http://198.20.0.1/', 'http://223.255.0.1/', 'https://[2606:4700::1111]/', 'https://example.com/']) expect(isSkipped(u, ''), u).toBe(false);
	});
});

import { describe, expect, it, vi } from 'vitest';
import { cleanTitle, decodeEntities, fetchTitle, isBotWall, parsePage, type FetchResult, type Requester } from '../src/title';

const page = (head: string) => `<!doctype html><html><head>${head}</head><body><title>Body title</title></body></html>`;
const ok = (text: string, contentType = 'text/html; charset=utf-8'): Requester => async () => ({ status: 200, contentType, text });

describe('title parse', () => {
	it('prefers og:title', () => {
		expect(parsePage(page('<title>Plain</title><meta name="twitter:title" content="Tw"><meta property="og:title" content="OG">')).title).toBe('OG');
	});
	it('takes twitter:title when og:title is missing or empty', () => {
		expect(parsePage(page('<title>Plain</title><meta property="og:title" content=" "><meta name="twitter:title" content="Tw">')).title).toBe('Tw');
	});
	it('takes the title tag last', () => {
		expect(parsePage(page('<title>\n  Plain   title\n</title>')).title).toBe('Plain title');
	});
	it('reads attributes in any order and quote style', () => {
		expect(parsePage(page("<META content='Single' PROPERTY='og:title'>")).title).toBe('Single');
		expect(parsePage(page('<meta content=Bare property=og:title>')).title).toBe('Bare');
	});
	it('ignores titles in comments and in the body', () => {
		expect(parsePage(page('<!-- <title>Old</title> --><title>New</title>')).title).toBe('New');
		expect(parsePage(page('')).title).toBe('');
	});
	it('reads the site name and the description', () => {
		const p = parsePage(page('<meta property="og:site_name" content="Site"><meta name="description" content="About &amp; more">'));
		expect(p.site).toBe('Site');
		expect(p.description).toBe('About & more');
	});
	it('reads an SVG title only when no head title exists', () => {
		expect(parsePage('<html><head><title>Head</title></head><body><svg><title>Icon</title></svg></body></html>').title).toBe('Head');
	});
});

describe('entities', () => {
	it('decodes named, decimal and hex references', () => {
		expect(decodeEntities('A &amp; B &lt;C&gt; &quot;D&quot; &#39;E&#39; &#x2014; &hellip; &eacute;')).toBe('A & B <C> "D" \'E\' — … é');
	});
	it('keeps unknown or bad references', () => {
		expect(decodeEntities('&nosuch; &#0; &#xD800; &#99999999;')).toBe('&nosuch; &#0; &#xD800; &#99999999;');
	});
	it('decodes one time only', () => {
		expect(decodeEntities('&amp;lt;')).toBe('&lt;');
	});
	it('decodes titles in the parse', () => {
		expect(parsePage(page('<title>Tom &amp; Jerry &#8211; Wiki</title>')).title).toBe('Tom & Jerry – Wiki');
	});
	it('removes tags and cuts long titles', () => {
		expect(cleanTitle('<b>Bold</b> text')).toBe('Bold text');
		const long = cleanTitle('x'.repeat(300));
		expect(long.length).toBe(200);
		expect(long.endsWith('…')).toBe(true);
	});
});

describe('bot walls', () => {
	it('detects bot wall and error titles', () => {
		for (const t of ['Just a moment...', 'Just a moment', 'Please wait…', 'Attention Required! | Cloudflare', 'Access Denied', 'Robot Check', '404 Not Found', 'Page not found', 'Sign in', '', '  ']) expect(isBotWall(t)).toBe(true);
	});
	it('keeps normal titles', () => {
		for (const t of ['Just a moment in history', 'How access control works', 'Not found yet, a novel']) {
			expect(isBotWall(t), t).toBe(false);
		}
		expect(isBotWall('How to sign in to Obsidian Sync')).toBe(false);
	});
});

describe('fetch and fallback', () => {
	it('returns the title of a good page', async () => {
		const r = await fetchTitle('https://a.com/x', ok(page('<title>Good</title>')), 5000, '');
		expect(r).toMatchObject({ title: 'Good', ok: true, reason: 'ok' });
	});
	it('falls back to the host on a 404', async () => {
		const r = await fetchTitle('https://www.a.com/x', async () => ({ status: 404, contentType: 'text/html', text: page('<title>Real looking</title>') }), 5000, '');
		expect(r).toMatchObject({ title: 'a.com', ok: false, reason: 'status' });
	});
	it('falls back to the host on a server error and on a redirect status', async () => {
		for (const status of [500, 301, 199]) {
			const r = await fetchTitle('https://a.com/x', async () => ({ status, contentType: 'text/html', text: '' }), 5000, '');
			expect(r.reason).toBe('status');
		}
	});
	it('falls back to the host on a bot wall', async () => {
		const r = await fetchTitle('https://shop.example.com/p', ok(page('<title>Just a moment...</title>')), 5000, '');
		expect(r).toMatchObject({ title: 'shop.example.com', ok: false, reason: 'bot-wall' });
	});
	it('falls back to the host on a timeout', async () => {
		vi.useFakeTimers();
		const never: Requester = () => new Promise<FetchResult>(() => undefined);
		const p = fetchTitle('https://slow.example.com', never, 5000, '');
		await vi.advanceTimersByTimeAsync(5001);
		await expect(p).resolves.toMatchObject({ title: 'slow.example.com', ok: false, reason: 'timeout' });
		vi.useRealTimers();
	});
	it('does not time out before the limit', async () => {
		vi.useFakeTimers();
		const slow: Requester = () => new Promise<FetchResult>((resolve) => setTimeout(() => resolve({ status: 200, contentType: 'text/html', text: '<title>Late</title>' }), 4000));
		const p = fetchTitle('https://slow.example.com', slow, 5000, '');
		await vi.advanceTimersByTimeAsync(4001);
		await expect(p).resolves.toMatchObject({ title: 'Late', ok: true });
		vi.useRealTimers();
	});
	it('falls back to the host on a network error', async () => {
		const r = await fetchTitle('https://a.com', () => Promise.reject(new Error('net::ERR_NAME_NOT_RESOLVED')), 5000, '');
		expect(r).toMatchObject({ title: 'a.com', reason: 'error' });
	});
	it('falls back to the host for a file that is not HTML', async () => {
		const r = await fetchTitle('https://a.com/f.pdf', ok('%PDF', 'application/pdf'), 5000, '');
		expect(r).toMatchObject({ title: 'a.com', reason: 'not-html' });
	});
	it('falls back to the host when the page has no title', async () => {
		const r = await fetchTitle('https://a.com', ok('<html><body>hi</body></html>'), 5000, '');
		expect(r).toMatchObject({ title: 'a.com', reason: 'no-title' });
	});
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: unknown[] = [];
let answer: { status: number; headers: Record<string, string>; arrayBuffer: ArrayBuffer } = { status: 200, headers: {}, arrayBuffer: new ArrayBuffer(0) };
const buf = (t: string) => new TextEncoder().encode(t).buffer as ArrayBuffer;

vi.mock('obsidian', async (importOriginal) => ({
	...(await importOriginal<object>()),
	requestUrl: (req: unknown) => {
		calls.push(req);
		return Promise.resolve(answer);
	},
}));

const { requestPage } = await import('../src/page-request');

beforeEach(() => {
	calls.length = 0;
});

describe('page request', () => {
	it('sends one GET to the pasted URL only, with throw off', async () => {
		answer = { status: 200, headers: { 'Content-Type': 'text/html' }, arrayBuffer: buf('<title>A</title>') };
		const r = await requestPage('https://a.com/x');
		expect(calls).toEqual([{ url: 'https://a.com/x', method: 'GET', headers: { Accept: 'text/html,application/xhtml+xml', Range: 'bytes=0-524287' }, throw: false }]);
		expect(r).toEqual({ status: 200, contentType: 'text/html', text: '<title>A</title>' });
	});
	it('gives no text for a file that is not HTML', async () => {
		answer = { status: 200, headers: { 'content-type': 'application/pdf' }, arrayBuffer: buf('%PDF') };
		expect((await requestPage('https://a.com/f.pdf')).text).toBe('');
	});
	it('gives no text for an error status', async () => {
		answer = { status: 404, headers: { 'content-type': 'text/html' }, arrayBuffer: buf('<title>Missing</title>') };
		expect(await requestPage('https://a.com/gone')).toEqual({ status: 404, contentType: 'text/html', text: '' });
	});
	it('reads at most 512 KB of a large page', async () => {
		answer = { status: 206, headers: { 'content-type': 'text/html' }, arrayBuffer: buf('<title>Big</title>' + 'x'.repeat(2_000_000)) };
		const r = await requestPage('https://a.com/big');
		expect(r.text.length).toBe(512 * 1024);
		expect(r.text.startsWith('<title>Big</title>')).toBe(true);
	});
	it('decodes a page in its character set', async () => {
		const latin1 = new Uint8Array([...new TextEncoder().encode('<title>Caf'), 0xe9, ...new TextEncoder().encode('</title>')]).buffer;
		answer = { status: 200, headers: { 'content-type': 'text/html; charset=ISO-8859-1' }, arrayBuffer: latin1 };
		expect((await requestPage('https://a.com/fr')).text).toBe('<title>Caf\u00e9</title>');
		const meta = new Uint8Array([...new TextEncoder().encode('<meta charset="windows-1252"><title>'), 0x93, 0x41, 0x94, ...new TextEncoder().encode('</title>')]).buffer;
		answer = { status: 200, headers: { 'content-type': 'text/html' }, arrayBuffer: meta };
		expect((await requestPage('https://a.com/w')).text).toContain('\u201cA\u201d');
		answer = { status: 200, headers: { 'content-type': 'text/html; charset=nonsense-9' }, arrayBuffer: buf('<title>\u00fc</title>') };
		expect((await requestPage('https://a.com/u')).text).toBe('<title>\u00fc</title>');
	});
});

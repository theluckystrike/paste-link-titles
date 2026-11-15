// s1115a A1. eslint-plugin-obsidianmd 0.6.0 (the directory scanner rules) flagged src/links.ts:300 (regex lookbehind,
// iOS before 16.4) and src/main.ts:88 (global document). These tests pin the replacement to the old behaviour.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from 'obsidian-test-mocks/obsidian';
import PasteLinkTitlesPlugin from '../src/main';
import { findStaleLinks, hostLabel, inCode, isUrl, type LinkHit } from '../src/links';
import { resetPro } from '../src/pro';
import manifest from '../manifest.json';

/** The 1.0.0 implementation with the lookbehind, as the reference. */
function reference(doc: string): LinkHit[] {
	const out: LinkHit[] = [];
	const re = /(?<!!)\[([^\]\n]*)\]\((<[^>\n]+>|[^\s)]+(?:\([^\s)]*\)[^\s)]*)*)\)/g;
	for (const m of doc.matchAll(re)) {
		const url = m[2]!.replace(/^<|>$/g, '');
		const text = m[1]!.replace(/\\([[\]\\])/g, '$1');
		if (!isUrl(url) || inCode(doc, m.index)) continue;
		if (text === url || text === hostLabel(url) || text === '') out.push({ from: m.index, to: m.index + m[0].length, text, url });
	}
	return out;
}

const DOCS = [
	'[https://a.com/x](https://a.com/x)',
	'![a.com](https://a.com/i.png) [a.com](https://a.com/p)',
	'!![a.com](https://a.com/p)',
	'![a [a.com](https://a.com/x)](https://b.com)',
	'x![](https://a.com)[](https://a.com/y)',
	'[a.com](https://a.com/x)![a.com](https://a.com/y)[a.com](https://a.com/z)',
	'\\![a.com](https://a.com/x)',
	'line one\r\n![b.com](https://b.com)\r\n[b.com](https://b.com/q)\r\n',
	'`[a.com](https://a.com)` [a.com](<https://a.com/a b>)',
	'```\n[a.com](https://a.com)\n```\n[a.com](https://a.com/w_(x))',
	'![[embed]] [[wiki]] [a.com](https://a.com)',
	'!',
	'',
];

afterEach(() => resetPro());

describe('findStaleLinks without lookbehind', () => {
	it.each(DOCS.map((d) => [JSON.stringify(d), d]))('matches the lookbehind version on %s', (_l, doc) => {
		expect(findStaleLinks(doc)).toEqual(reference(doc));
	});

	it('matches the lookbehind version on 300 random documents', () => {
		const parts = ['!', '[', ']', '(', ')', 'a.com', 'https://a.com', ' ', '\n', '`', '<', '>', 'x'];
		let seed = 7;
		const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
		for (let i = 0; i < 300; i++) {
			let doc = '';
			for (let j = 0; j < 30; j++) doc += parts[Math.floor(rnd() * parts.length)];
			expect(findStaleLinks(doc), doc).toEqual(reference(doc));
		}
	});

	it('skips an image link and still finds the link after it', () => {
		expect(findStaleLinks('![a.com](https://a.com/i.png) [a.com](https://a.com/p)').map((h) => h.url)).toEqual(['https://a.com/p']);
	});
});

describe('plain paste key in popout windows', () => {
	const fire = (doc: Document) => doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'V', shiftKey: true, ctrlKey: true }));

	it('marks Ctrl+Shift+V in the main window and in a popout window, with one listener per document', async () => {
		const app = App.createConfigured__({ files: { 'notes/a.md': '# A' } });
		const plugin = new PasteLinkTitlesPlugin(app as never, manifest as never);
		vi.spyOn(plugin, 'saveData').mockResolvedValue();
		// load() (not onload()) so that unload() runs the registered cleanups.
		plugin.load();
		await new Promise((r) => setTimeout(r, 30));
		plugin.plainAt = 0;
		fire(document);
		expect(plugin.plainAt).toBeGreaterThan(0);

		const popout = document.implementation.createHTMLDocument('popout');
		const add = vi.spyOn(popout, 'addEventListener');
		app.workspace.trigger('window-open', { doc: popout }, window);
		app.workspace.trigger('window-open', { doc: popout }, window);
		expect(add.mock.calls.filter((c) => c[0] === 'keydown')).toHaveLength(1);
		plugin.plainAt = 0;
		fire(popout);
		expect(plugin.plainAt).toBeGreaterThan(0);

		plugin.plainAt = 0;
		popout.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }));
		expect(plugin.plainAt).toBe(0);
		plugin.unload();
		plugin.plainAt = 0;
		fire(document);
		fire(popout);
		expect(plugin.plainAt).toBe(0);
	});

	it('drops the listener of a popout window when it closes, and keeps the main window listener (R1-A1 LOW)', async () => {
		const app = App.createConfigured__({ files: { 'notes/a.md': '# A' } });
		const plugin = new PasteLinkTitlesPlugin(app as never, manifest as never);
		vi.spyOn(plugin, 'saveData').mockResolvedValue();
		// load() (not onload()) so that unload() runs the registered cleanups.
		plugin.load();
		await new Promise((r) => setTimeout(r, 30));
		const popout = document.implementation.createHTMLDocument('popout');
		app.workspace.trigger('window-open', { doc: popout }, window);
		app.workspace.trigger('window-close', { doc: popout }, window);
		plugin.plainAt = 0;
		fire(popout);
		expect(plugin.plainAt).toBe(0);
		app.workspace.trigger('window-close', { doc: document }, window);
		fire(document);
		expect(plugin.plainAt).toBeGreaterThan(0);
		app.workspace.trigger('window-open', { doc: popout }, window);
		plugin.plainAt = 0;
		fire(popout);
		expect(plugin.plainAt).toBeGreaterThan(0);
		plugin.unload();
	});
});

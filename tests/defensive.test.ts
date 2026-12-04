import { describe, expect, it, vi } from 'vitest';
import { App } from 'obsidian-test-mocks/obsidian';
import manifest from '../manifest.json';
import PasteLinkTitlesPlugin from '../src/main';
import { findBareUrls, inCodeFence, inFrontMatter, inInlineCode, isSkipped, locateUrl, splitUrls } from '../src/links';
import { nextRefNumber, parseRules, today } from '../src/format';
import { applyChanges, mapLimit } from '../src/paste';
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/settings';
import { decodeHtml, fetchTitle } from '../src/title';

describe('defensive edge cases', () => {
	it('handles UTF-8 BOM and CRLF in front matter, code fences, bare URLs, skip lists, and rules', () => {
		const fmDoc = '\uFEFF---\r\nsource: https://example.com/in-fm\r\n...\r\nhttps://example.com/body\r\n';
		expect(inFrontMatter(fmDoc, 12)).toBe(true);
		expect(inFrontMatter(fmDoc, fmDoc.indexOf('https://example.com/body'))).toBe(false);
		expect(findBareUrls(fmDoc).map((u) => u.url)).toEqual(['https://example.com/body']);

		const fenceDoc = '\uFEFF```ts\r\nhttps://example.com/code\r\n```\r\n';
		expect(inCodeFence(fenceDoc, fenceDoc.indexOf('https://example.com/code'))).toBe(true);

		expect(isSkipped('https://example.com/page', '\uFEFFexample.com\r\n')).toBe(true);
		expect(isSkipped(null as never, 'example.com')).toBe(true);
		expect(isSkipped('https://example.com/page', null as never)).toBe(false);

		const parsed = parseRules('\uFEFFexample.com | \\s-\\sSite$ |\r\n');
		expect(parsed.errors).toEqual([]);
		expect(parsed.rules).toHaveLength(1);
		expect(parsed.rules[0]!.host).toBe('example.com');
		expect(parseRules(null as never)).toEqual({ rules: [], errors: [] });

		expect(nextRefNumber('\uFEFF[4]: https://example.com\r\n')).toBe(5);
		expect(nextRefNumber(null as never)).toBe(1);
	});

	it('guards NaN, negative, and non-string inputs in link helpers and formatters', () => {
		expect(splitUrls(null as never)).toBeNull();
		expect(inFrontMatter(null as never, 0)).toBe(false);
		expect(inFrontMatter('---\na: 1\n---\n', Number.NaN)).toBe(false);
		expect(inCodeFence(null as never, 0)).toBe(false);
		expect(inCodeFence('```\na\n```', -1)).toBe(false);
		expect(inInlineCode(null as never, 0)).toBe(false);
		expect(inInlineCode('`a`', Number.NaN)).toBe(false);
		expect(findBareUrls(null as never)).toEqual([]);
		expect(locateUrl('see https://example.com here', 'https://example.com', Number.NaN)).toBe(4);
		expect(locateUrl(null as never, 'https://example.com', 0)).toBeNull();
		expect(today(new Date('invalid'))).toMatch(/^\d{4}-\d{2}-\d{2}$/);
	});

	it('guards mapLimit, applyChanges, normalizeSettings, decodeHtml, and fetchTitle', async () => {
		expect(await mapLimit([1, 2, 3], 0, async (n) => n * 2)).toEqual([2, 4, 6]);
		expect(await mapLimit([1, 2], Number.NaN, async (n) => n + 1)).toEqual([2, 3]);
		expect(await mapLimit([], 4, async (n) => n)).toEqual([]);

		expect(applyChanges(null as never, [])).toBe('');
		expect(applyChanges('abc', null as never)).toBe('abc');

		expect(normalizeSettings([] as never)).toEqual(DEFAULT_SETTINGS);
		expect(normalizeSettings({ timeoutSeconds: Number.NaN })).toEqual(DEFAULT_SETTINGS);

		expect(decodeHtml(null as never, 'text/html')).toBe('');
		expect(decodeHtml(new ArrayBuffer(0), 'text/html')).toBe('');

		const res = await fetchTitle(
			'https://example.com',
			async () => ({ status: 200, contentType: 'text/html', text: '<title>Safe</title>' }),
			Number.NaN,
			'',
		);
		expect(res.ok).toBe(true);
		expect(res.title).toBe('Safe');
	});

	it('clears plugin references on onunload and ignores layout callbacks after unload', async () => {
		const app = App.createConfigured__();
		let ready: () => unknown = () => undefined;
		vi.spyOn(app.workspace, 'onLayoutReady').mockImplementation((cb) => {
			ready = cb;
		});
		const interval = vi.spyOn(window, 'setInterval');
		const plugin = new PasteLinkTitlesPlugin(app as never, manifest as never);
		await plugin.onload();
		plugin.plainAt = 12345;
		plugin.onunload();

		expect(plugin.pro).toBeNull();
		expect(plugin.plainAt).toBe(0);
		ready();
		expect(interval).not.toHaveBeenCalled();
		vi.restoreAllMocks();
	});
});

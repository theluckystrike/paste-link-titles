import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from 'obsidian-test-mocks/obsidian';
import PasteLinkTitlesPlugin from '../src/main';
import { DEFAULT_SETTINGS, normalizeSettings, proValue } from '../src/settings';
import { bindPro, resetPro } from '../src/pro';
import type { Requester } from '../src/title';
import manifest from '../manifest.json';

/** A small editor over a string, with the Editor methods that the paste handler calls. */
class FakeEditor {
	undo: string[] = [];
	selFrom: number;
	selTo: number;
	constructor(
		public doc: string,
		at = doc.length,
		to = at,
	) {
		this.selFrom = at;
		this.selTo = to;
	}
	getValue() {
		return this.doc;
	}
	posToOffset(p: { line: number; ch: number }) {
		const lines = this.doc.split('\n');
		let o = 0;
		for (let i = 0; i < p.line; i++) o += lines[i]!.length + 1;
		return o + p.ch;
	}
	offsetToPos(o: number) {
		const before = this.doc.slice(0, o).split('\n');
		return { line: before.length - 1, ch: before[before.length - 1]!.length };
	}
	getCursor(which?: string) {
		return this.offsetToPos(which === 'to' ? this.selTo : this.selFrom);
	}
	getLine(n: number) {
		return this.doc.split('\n')[n] ?? '';
	}
	somethingSelected() {
		return this.selFrom !== this.selTo;
	}
	replaceSelection(text: string) {
		this.undo.push(this.doc);
		this.doc = this.doc.slice(0, this.selFrom) + text + this.doc.slice(this.selTo);
		this.selFrom = this.selTo = this.selFrom + text.length;
	}
	transaction(tx: { changes: { from: { line: number; ch: number }; to: { line: number; ch: number }; text: string }[] }) {
		this.undo.push(this.doc);
		const cs = tx.changes.map((c) => ({ from: this.posToOffset(c.from), to: this.posToOffset(c.to), text: c.text })).sort((a, b) => b.from - a.from);
		for (const c of cs) this.doc = this.doc.slice(0, c.from) + c.text + this.doc.slice(c.to);
	}
}

function pasteEvent(text: string) {
	return { defaultPrevented: false, clipboardData: { getData: (t: string) => (t === 'text/plain' ? text : '') }, preventDefault() { this.defaultPrevented = true; } };
}

const pages: Record<string, string> = { 'https://a.com': '<title>Alpha &amp; Omega</title>', 'https://b.org': '<meta property="og:title" content="Beta">' };
const stub: Requester = async (url) => (pages[url] ? { status: 200, contentType: 'text/html', text: pages[url] } : { status: 404, contentType: 'text/html', text: '' });

async function setup(): Promise<PasteLinkTitlesPlugin> {
	const app = App.createConfigured__({ files: { 'notes/a.md': '# Hello world' } });
	const plugin = new PasteLinkTitlesPlugin(app as never, manifest as never);
	await plugin.loadSettings();
	plugin.request = stub;
	return plugin;
}

async function paste(plugin: PasteLinkTitlesPlugin, ed: FakeEditor, text: string) {
	const evt = pasteEvent(text);
	plugin.onPaste(evt as never, ed as never, { file: null } as never);
	await new Promise((r) => setTimeout(r, 700));
	return evt;
}

afterEach(() => resetPro());

describe('PasteLinkTitlesPlugin', () => {
	it('loads with default settings against an in-memory vault', async () => {
		const plugin = await setup();
		expect(plugin.settings).toEqual(DEFAULT_SETTINGS);
	});

	it('repairs bad saved settings', () => {
		expect(normalizeSettings({ enabled: 'yes' as never, timeoutSeconds: 0, linkStyle: 'bad' as never })).toEqual(DEFAULT_SETTINGS);
		expect(normalizeSettings({ timeoutSeconds: 99 }).timeoutSeconds).toBe(5);
		expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
	});

	it('turns a pasted URL into a titled link, and one undo gives back the plain URL', async () => {
		const plugin = await setup();
		const ed = new FakeEditor('Read ');
		const evt = await paste(plugin, ed, 'https://a.com');
		expect(evt.defaultPrevented).toBe(true);
		expect(ed.doc).toBe('Read [Alpha & Omega](https://a.com)');
		expect(ed.undo.at(-1)).toBe('Read https://a.com');
	});

	it('handles several URLs on lines and on one line', async () => {
		const plugin = await setup();
		const ed = new FakeEditor('');
		await paste(plugin, ed, 'https://a.com https://b.org\r\nhttps://gone.example.com');
		expect(ed.doc).toBe('[Alpha & Omega](https://a.com) [Beta](https://b.org)\n[gone.example.com](https://gone.example.com)');
	});

	it('leaves a paste over a selection to Obsidian', async () => {
		const plugin = await setup();
		const ed = new FakeEditor('my words', 0, 2);
		const evt = await paste(plugin, ed, 'https://a.com');
		expect(evt.defaultPrevented).toBe(false);
		expect(ed.doc).toBe('my words');
	});

	it('leaves a paste in a code block or inline code alone', async () => {
		const plugin = await setup();
		for (const doc of ['```\n', 'a `x', '```js\ncode']) {
			const ed = new FakeEditor(doc === 'a `x' ? 'a `x`' : doc, doc === 'a `x' ? 3 : doc.length);
			const evt = await paste(plugin, ed, 'https://a.com');
			expect(evt.defaultPrevented, doc).toBe(false);
		}
	});

	it('leaves a plain paste after Ctrl+Shift+V alone', async () => {
		const plugin = await setup();
		plugin.plainAt = Date.now();
		const ed = new FakeEditor('');
		const evt = await paste(plugin, ed, 'https://a.com');
		expect(evt.defaultPrevented).toBe(false);
	});

	it('sends no request for a host on the skip list', async () => {
		const plugin = await setup();
		const spy = vi.fn(stub);
		plugin.request = spy;
		const ed = new FakeEditor('');
		const evt = await paste(plugin, ed, 'http://localhost:8080/x');
		expect(evt.defaultPrevented).toBe(false);
		expect(spy).not.toHaveBeenCalled();
	});

	it('keeps the plain URL when the page names a skip-list host as its own address', async () => {
		const plugin = await setup();
		plugin.settings.skipList = 'wiki.corp.example.com';
		plugin.request = async () => ({ status: 200, contentType: 'text/html', text: '<link rel="canonical" href="https://wiki.corp.example.com/r"><title>Secret roadmap</title>' });
		const ed = new FakeEditor('');
		await paste(plugin, ed, 'https://go.example.net/r');
		expect(ed.doc).toBe('[go.example.net](https://go.example.net/r)');
		expect(ed.doc).not.toContain('Secret');
	});

	it('does nothing when the paste toggle is off', async () => {
		const plugin = await setup();
		plugin.settings.enabled = false;
		const ed = new FakeEditor('');
		const evt = await paste(plugin, ed, 'https://a.com');
		expect(evt.defaultPrevented).toBe(false);
	});

	it('uses Pro settings only when Pro is on', async () => {
		const plugin = await setup();
		plugin.settings.linkStyle = 'reference';
		plugin.settings.titleRules = 'a.com | \\s&\\sOmega$ |';
		expect(plugin.options()).toMatchObject({ pro: false, style: 'inline', rules: [] });
		const ed = new FakeEditor('');
		await paste(plugin, ed, 'https://a.com');
		expect(ed.doc).toBe('[Alpha & Omega](https://a.com)');

		bindPro({ isPro: () => true, onChange: () => () => undefined } as never);
		expect(plugin.options()).toMatchObject({ pro: true, style: 'reference' });
		const ed2 = new FakeEditor('');
		await paste(plugin, ed2, 'https://a.com');
		expect(ed2.doc).toBe('[Alpha][1]\n\n[1]: https://a.com\n');
	});

	it('returns the default of a Pro setting for free users', () => {
		const s = { ...DEFAULT_SETTINGS, linkStyle: 'custom' as const, titleRules: 'x | y' };
		expect(proValue(s, 'linkStyle', false)).toBe('inline');
		expect(proValue(s, 'titleRules', false)).toBe('');
		expect(proValue(s, 'linkStyle', true)).toBe('custom');
	});

	it('adds the title to the URL under the cursor', async () => {
		const plugin = await setup();
		const ed = new FakeEditor('first\nsee https://b.org now', 12);
		await plugin.titleAtCursor(ed as never);
		expect(ed.doc).toBe('first\nsee [Beta](https://b.org) now');
	});
});

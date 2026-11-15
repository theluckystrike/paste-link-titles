// Paste behaviour in a real Obsidian editor. The plugin requester is a stub inside the app, so no test sends a network request.
// Each test fires the editor-paste event of the workspace with a real ClipboardEvent, the same event that Obsidian fires on Ctrl+V.
import { browser, expect } from '@wdio/globals';
import { obsidianPage } from 'wdio-obsidian-service';
import { pluginId } from './load';

interface PasteRun {
	doc: string;
	calls: string[];
	prevented: boolean;
}

/** Pages of the stub requester. A URL that is not here gets a 404. */
const PAGES: Record<string, string> = {
	'https://a.example.com/one': '<html><head><title>Alpha page</title></head></html>',
	'https://b.example.org/two': '<html><head><meta property="og:title" content="Beta page"></head></html>',
	'https://wall.example.net/x': '<html><head><title>Just a moment...</title></head></html>',
	'https://go.example.net/r': '<html><head><link rel="canonical" href="https://wiki.corp.example.com/roadmap"><title>Secret roadmap</title></head></html>',
};

/** Sets the note text and caret, pastes text, waits for the titles and returns the note and the requested URLs. */
async function pasteIn(doc: string, at: number, text: string, skipList?: string): Promise<PasteRun> {
	await obsidianPage.write('Paste.md', doc);
	await obsidianPage.openFile('Paste.md');
	return browser.executeObsidian(
		async ({ app, obsidian }, id, doc, at, text, pages, skipList) => {
			interface Plugin {
				request: (url: string) => Promise<{ status: number; contentType: string; text: string }>;
				settings: { skipList: string };
			}
			const plugin = (app as unknown as { plugins: { plugins: Record<string, Plugin> } }).plugins.plugins[id]!;
			const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView)!;
			const editor = view.editor;
			editor.setValue(doc);
			editor.setCursor(editor.offsetToPos(at));
			const calls: string[] = [];
			const original = plugin.request;
			const originalSkip = plugin.settings.skipList;
			// WebDriver sends a missing argument as null.
			if (typeof skipList === 'string') plugin.settings.skipList = skipList;
			plugin.request = async (url) => {
				calls.push(url);
				const page = pages[url];
				return page ? { status: 200, contentType: 'text/html', text: page } : { status: 404, contentType: 'text/html', text: '' };
			};
			try {
				const data = new DataTransfer();
				data.setData('text/plain', text);
				const evt = new ClipboardEvent('paste', { clipboardData: data, cancelable: true });
				app.workspace.trigger('editor-paste', evt, editor, view);
				// When no handler takes the paste, the editor pastes the plain text.
				if (!evt.defaultPrevented) editor.replaceSelection(text);
				await new Promise((r) => setTimeout(r, 1500));
				return { doc: editor.getValue(), calls, prevented: evt.defaultPrevented };
			} finally {
				plugin.request = original;
				plugin.settings.skipList = originalSkip;
			}
		},
		pluginId,
		doc,
		at,
		text,
		PAGES,
		skipList ?? null,
	);
}

describe(`${pluginId} paste behaviour`, function () {
	it('turns one pasted URL into a Markdown link with the page title', async function () {
		const r = await pasteIn('See ', 4, 'https://a.example.com/one');
		expect(r).toEqual({ doc: 'See [Alpha page](https://a.example.com/one)', calls: ['https://a.example.com/one'], prevented: true });
	});

	it('links each URL of a multi-URL paste, one request per URL', async function () {
		const r = await pasteIn('', 0, 'https://a.example.com/one\nhttps://b.example.org/two https://a.example.com/one');
		expect(r.doc).toBe('[Alpha page](https://a.example.com/one)\n[Beta page](https://b.example.org/two) [Alpha page](https://a.example.com/one)');
		expect([...r.calls].sort()).toEqual(['https://a.example.com/one', 'https://b.example.org/two']);
	});

	it('leaves a paste in a fenced code block as plain text, with no request', async function () {
		const doc = '```\n\n```';
		const r = await pasteIn(doc, 4, 'https://a.example.com/one');
		expect(r).toEqual({ doc: '```\nhttps://a.example.com/one\n```', calls: [], prevented: false });
	});

	it('sends no request for a host on the skip list', async function () {
		const r = await pasteIn('', 0, 'https://a.example.com/one', 'a.example.com');
		expect(r).toEqual({ doc: 'https://a.example.com/one', calls: [], prevented: false });
	});

	it('uses the host name when the page is a bot wall', async function () {
		const r = await pasteIn('', 0, 'https://wall.example.net/x');
		expect(r.doc).toBe('[wall.example.net](https://wall.example.net/x)');
		expect(r.calls).toEqual(['https://wall.example.net/x']);
	});

	it('gives no title when the answer names a skip-list host as its own address', async function () {
		const r = await pasteIn('', 0, 'https://go.example.net/r', 'wiki.corp.example.com');
		expect(r.doc).toBe('[go.example.net](https://go.example.net/r)');
		expect(r.doc).not.toContain('Secret');
	});
});

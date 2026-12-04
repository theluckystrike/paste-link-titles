import { MarkdownView, Modal, Notice, Plugin, Setting, TFile, normalizePath, type App, type Editor, type MarkdownFileInfo } from 'obsidian';
import type { SponsorsManager } from './license/index';
import { createGitHubSponsors } from './license/github-obsidian';
import { SPONSORS, bindPro, isPro, proNotice, resetPro } from './pro';
import { DEFAULT_SETTINGS, PRO_LEADS, PasteLinkTitlesSettingTab, normalizeSettings, proValue, type PasteLinkTitlesSettings } from './settings';
import { decidePaste, findBareUrls, findStaleLinks, inCode, inFrontMatter, isSkipped, urlAt } from './links';
import { pageProperties, parseRules } from './format';
import { applyChanges, bareUrlChanges, lookup, mapLimit, pasteChanges, placeUrls, refreshChanges, type Change, type LinkOptions, type Lookup } from './paste';
import type { Requester } from './title';
import { requestPage } from './page-request';

/** How often to ask the license state whether a check is due. It sends a request only when signed in and due (7 days). */
const PRO_TICK_MS = 6 * 60 * 60 * 1000;
/** A paste within this time after Ctrl+Shift+V or Cmd+Shift+V is a plain paste. */
const PLAIN_WINDOW_MS = 1000;
/** The link edit waits at least this long after the paste, so the editor keeps the plain URL as its own undo tier. */
const UNDO_GAP_MS = 600;
/** At most this many requests at the same time. */
const PARALLEL = 4;
/** A folder batch reads at most this many URLs. */
const BATCH_LIMIT = 200;

/** One GET request to the page itself (src/page-request.ts). No other service is used. */
export const obsidianRequest: Requester = requestPage;

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

class ConfirmModal extends Modal {
	private done = false;
	constructor(
		app: App,
		private readonly heading: string,
		private readonly body: (el: HTMLElement) => void,
		private readonly action: string,
		private readonly resolve: (ok: boolean) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle(this.heading);
		this.body(this.contentEl);
		new Setting(this.contentEl)
			.addButton((b) => b.setButtonText('Cancel').onClick(() => this.finish(false)))
			.addButton((b) =>
				b
					.setButtonText(this.action)
					.setCta()
					.onClick(() => this.finish(true)),
			);
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.done) this.resolve(false);
	}

	private finish(ok: boolean): void {
		this.done = true;
		this.resolve(ok);
		this.close();
	}
}

export default class PasteLinkTitlesPlugin extends Plugin {
	settings: PasteLinkTitlesSettings = { ...DEFAULT_SETTINGS };
	/** GitHub Sponsors Pro state. Created in onload; null before that. */
	pro: SponsorsManager | null = null;
	/** Time of the last Ctrl+Shift+V or Cmd+Shift+V. */
	plainAt = 0;
	/** The requester. Tests replace it. */
	request: Requester = obsidianRequest;
	private settingTab: PasteLinkTitlesSettingTab | null = null;
	private unloaded = false;

	async onload(): Promise<void> {
		this.unloaded = false;
		this.register(() => {
			this.unloaded = true;
		});
		await this.loadSettings();
		if (this.unloaded) return;
		// No request here: a Pro request needs a GitHub sign in first (Settings, Pro, Sign in with GitHub).
		const pro = createGitHubSponsors(this.app, this.manifest.id, SPONSORS, this);
		pro.init();
		this.pro = pro;
		bindPro(pro);
		this.register(pro.onChange(() => this.settingTab?.update()));
		this.settingTab = new PasteLinkTitlesSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);

		this.registerEvent(this.app.workspace.on('editor-paste', (evt, editor, info) => this.onPaste(evt, editor, info)));
		// Shift+Mod+V marks a plain paste, in the main window and in each popout window.
		const onKeyDown = (evt: KeyboardEvent) => {
			if (evt.key.toLowerCase() === 'v' && evt.shiftKey && (evt.ctrlKey || evt.metaKey)) this.plainAt = Date.now();
		};
		// One listener per document. A popout window drops its listener when it closes, the rest go on unload.
		const listeners = new Map<Document, () => void>();
		const listen = (doc: Document) => {
			if (listeners.has(doc)) return;
			doc.addEventListener('keydown', onKeyDown, { capture: true });
			listeners.set(doc, () => doc.removeEventListener('keydown', onKeyDown, { capture: true }));
		};
		const unlisten = (doc: Document) => {
			listeners.get(doc)?.();
			listeners.delete(doc);
		};
		this.register(() => {
			for (const off of listeners.values()) off();
			listeners.clear();
		});
		const main = this.app.workspace.containerEl.doc;
		listen(main);
		this.app.workspace.iterateAllLeaves((leaf) => listen(leaf.view.containerEl.doc));
		this.registerEvent(this.app.workspace.on('window-open', (win) => listen(win.doc)));
		this.registerEvent(this.app.workspace.on('window-close', (win) => {
			if (win.doc !== main) unlisten(win.doc);
		}));

		this.addCommand({ id: 'title-at-cursor', name: 'Add a title to the URL at the caret', editorCallback: (editor) => void this.titleAtCursor(editor) });
		this.addCommand({ id: 'titles-in-note', name: 'Add titles to all bare links in this note', editorCallback: (editor, info) => void this.titlesInNote(editor, info) });
		this.addCommand({ id: 'refresh-titles', name: 'Refresh link titles in this note', editorCallback: (editor, info) => void this.refreshNote(editor, info) });
		this.addCommand({ id: 'titles-in-folder', name: 'Add titles to bare links in the folder of this note', callback: () => void this.titlesInFolder() });
		this.addCommand({ id: 'page-properties', name: 'Write page details to the properties of this note', callback: () => void this.pageToProperties() });

		this.app.workspace.onLayoutReady(() => {
			if (this.unloaded) return;
			void pro.refresh();
			this.registerInterval(window.setInterval(() => void pro.refresh(), PRO_TICK_MS));
		});
	}

	onunload(): void {
		this.unloaded = true;
		this.pro = null;
		this.settingTab = null;
		this.plainAt = 0;
		resetPro();
	}

	async loadSettings(): Promise<void> {
		this.settings = normalizeSettings((await this.loadData()) as Partial<PasteLinkTitlesSettings> | null);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	/** The link options in effect. Without Pro the rules and formats are off. */
	options(): LinkOptions {
		const pro = isPro();
		return {
			pro,
			rules: parseRules(proValue(this.settings, 'titleRules', pro)).rules,
			style: proValue(this.settings, 'linkStyle', pro),
			template: proValue(this.settings, 'linkTemplate', pro),
			timeoutMs: this.settings.timeoutSeconds * 1000,
			skipList: this.settings.skipList,
		};
	}

	/** Looks up each URL once, with at most PARALLEL requests at the same time. */
	async lookupAll(urls: string[], o: LinkOptions): Promise<Map<string, Lookup>> {
		const unique = [...new Set(urls)];
		const found = await mapLimit(unique, PARALLEL, (u) => lookup(u, this.request, o));
		return new Map(found.map((l) => [l.url, l]));
	}

	onPaste(evt: ClipboardEvent, editor: Editor, info: MarkdownView | MarkdownFileInfo): void {
		if (evt.defaultPrevented) return;
		const text = (evt.clipboardData?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n');
		const start = editor.posToOffset(editor.getCursor('from'));
		const decision = decidePaste({
			text,
			hasSelection: editor.somethingSelected(),
			plain: Date.now() - this.plainAt < PLAIN_WINDOW_MS,
			inCode: inCode(editor.getValue(), start),
			inFrontMatter: inFrontMatter(editor.getValue(), start),
			enabled: this.settings.enabled,
			skipList: this.settings.skipList,
		});
		if (decision.action !== 'links') return;
		evt.preventDefault();
		// First the plain text, so one undo after the link edit gives back the plain URL.
		editor.replaceSelection(text);
		const placed = placeUrls(decision.parts, start).filter((p) => decision.fetch.includes(p.url));
		void this.finishPaste(editor, info.file?.path ?? null, placed);
	}

	private async finishPaste(editor: Editor, path: string | null, placed: ReturnType<typeof placeUrls>): Promise<void> {
		const began = Date.now();
		const o = this.options();
		const found = await this.lookupAll(
			placed.map((p) => p.url),
			o,
		);
		const wait = UNDO_GAP_MS - (Date.now() - began);
		if (wait > 0) await sleep(wait);
		if (this.unloaded) return;
		// The user can open another note in the same editor while the titles load. Then nothing changes.
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (path !== null && view?.editor === editor && view.file?.path !== path) return;
		this.apply(editor, pasteChanges(editor.getValue(), placed, found, o));
	}

	private apply(editor: Editor, changes: Change[]): void {
		if (changes.length === 0) return;
		editor.transaction({ changes: changes.map((c) => ({ from: editor.offsetToPos(c.from), to: editor.offsetToPos(c.to), text: c.text })) });
	}

	async titleAtCursor(editor: Editor): Promise<void> {
		const cur = editor.getCursor();
		const line = editor.getLine(cur.line);
		const hit = urlAt(line, cur.ch);
		if (!hit) {
			new Notice('No bare link at the caret.');
			return;
		}
		if (isSkipped(hit.url, this.settings.skipList)) {
			new Notice('This host is on the skip list. No request was sent.');
			return;
		}
		const lineStart = editor.posToOffset({ line: cur.line, ch: 0 });
		const o = this.options();
		const found = await this.lookupAll([hit.url], o);
		this.apply(editor, pasteChanges(editor.getValue(), [{ url: hit.url, at: lineStart + hit.from }], found, o));
	}

	private bareToFetch(doc: string): string[] {
		return [...new Set(findBareUrls(doc).map((u) => u.url))].filter((u) => !isSkipped(u, this.settings.skipList));
	}

	async titlesInNote(editor: Editor, info: MarkdownView | MarkdownFileInfo): Promise<void> {
		const all = findBareUrls(editor.getValue()).filter((u) => !isSkipped(u.url, this.settings.skipList));
		if (all.length === 0) {
			new Notice('This note has no bare links.');
			return;
		}
		const n = all.length;
		const ok = await this.confirm('Add link titles', `Add titles to ${n} bare ${n === 1 ? 'URL' : 'URLs'} in this note? Each page gets one request.`, 'Add titles');
		if (!ok) return;
		const path = info.file?.path ?? null;
		const o = this.options();
		const found = await this.lookupAll(
			all.map((u) => u.url),
			o,
		);
		if (path !== null && info.file?.path !== path) return;
		const changes = bareUrlChanges(editor.getValue(), found, o, (l) => !isSkipped(l.url, this.settings.skipList));
		this.apply(editor, changes);
		new Notice(`Added ${changes.filter((c) => c.from !== c.to).length} link titles.`);
	}

	async refreshNote(editor: Editor, info: MarkdownView | MarkdownFileInfo): Promise<void> {
		if (!isPro()) {
			proNotice(PRO_LEADS.refresh);
			return;
		}
		const urls = [...new Set(findStaleLinks(editor.getValue()).map((h) => h.url))].filter((u) => !isSkipped(u, this.settings.skipList));
		if (urls.length === 0) {
			new Notice('No links with a URL or host name as the text.');
			return;
		}
		const path = info.file?.path ?? null;
		const o = this.options();
		const found = await this.lookupAll(urls, o);
		if (path !== null && info.file?.path !== path) return;
		const changes = refreshChanges(editor.getValue(), found, o);
		this.apply(editor, changes);
		new Notice(`Refreshed ${changes.length} of ${urls.length} link titles.`);
	}

	async titlesInFolder(): Promise<void> {
		if (!isPro()) {
			proNotice(PRO_LEADS.batch);
			return;
		}
		const active = this.app.workspace.getActiveFile();
		const folder = active?.parent ?? this.app.vault.getRoot();
		const folderPrefix = folder.isRoot() ? '' : `${folder.path.replace(/\\/g, '/')}/`;
		const files = this.app.vault.getMarkdownFiles().filter((f) => folder.isRoot() || f.path.replace(/\\/g, '/').startsWith(folderPrefix));
		const plan: { file: TFile; urls: string[] }[] = [];
		let total = 0;
		for (const file of files) {
			if (total >= BATCH_LIMIT) break;
			const urls = this.bareToFetch(await this.app.vault.cachedRead(file)).slice(0, BATCH_LIMIT - total);
			if (urls.length) plan.push({ file, urls });
			total += urls.length;
		}
		if (total === 0) {
			new Notice('No bare links in this folder.');
			return;
		}
		const where = folder.isRoot() ? 'the vault' : folder.path;
		// Only the local scan runs before the confirm. No request goes out until the user selects Apply.
		const ok = await this.confirm(
			'Add link titles to a folder',
			`${total} bare URLs in ${plan.length} notes of ${where}. Each page gets one request after you select Apply.`,
			'Apply',
			(el) => {
				const table = el.createEl('table', { cls: 'plt-preview' });
				const head = table.createEl('tr');
				for (const h of ['Note', 'Bare URLs']) head.createEl('th', { text: h });
				for (const p of plan.slice(0, 50)) {
					const row = table.createEl('tr');
					row.createEl('td', { text: p.file.basename });
					row.createEl('td', { text: String(p.urls.length) });
				}
			},
		);
		if (!ok) return;
		const o = this.options();
		const found = await this.lookupAll(
			plan.flatMap((p) => p.urls),
			o,
		);
		const lines = ['| Note | URL | Title |', '| --- | --- | --- |'];
		for (const p of plan) {
			await this.app.vault.process(p.file, (doc) => applyChanges(doc, bareUrlChanges(doc, found, o, (l) => p.urls.includes(l.url))));
			for (const u of p.urls) lines.push(`| [[${p.file.path}\\|${p.file.basename}]] | ${u} | ${(found.get(u)?.values.title ?? '').replace(/\|/g, '\\|')} |`);
		}
		const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '');
		const base = folder.isRoot() ? '' : `${folder.path}/`;
		const report = normalizePath(`${base}Link titles report ${stamp}.md`);
		if (!this.app.vault.getFileByPath(report)) await this.app.vault.create(report, `${lines.join('\n')}\n`);
		new Notice(`Added titles to ${total} URLs in ${plan.length} notes. The report is ${report}.`);
	}

	async pageToProperties(): Promise<void> {
		if (!isPro()) {
			proNotice(PRO_LEADS.properties);
			return;
		}
		const file = this.app.workspace.getActiveFile();
		if (!(file instanceof TFile) || file.extension !== 'md') {
			new Notice('Open a note first.');
			return;
		}
		const doc = await this.app.vault.cachedRead(file);
		const fm: Record<string, unknown> | undefined = this.app.metadataCache.getFileCache(file)?.frontmatter;
		const fromFm = typeof fm?.source === 'string' ? fm.source : '';
		const url = fromFm || findBareUrls(doc)[0]?.url || findStaleLinks(doc)[0]?.url || /\]\((https?:\/\/[^\s)]+)\)/.exec(doc)?.[1] || '';
		if (!url) {
			new Notice('This note has no URL.');
			return;
		}
		if (isSkipped(url, this.settings.skipList)) {
			new Notice('This host is on the skip list. No request was sent.');
			return;
		}
		const found = await this.lookupAll([url], this.options());
		const l = found.get(url)!;
		if (!l.result.ok) {
			new Notice(`The page gave no title. Only the source property was written.`);
		}
		const props = pageProperties(l.result.ok ? l.values : { ...l.values, title: '', site: '', description: '' });
		await this.app.fileManager.processFrontMatter(file, (front: Record<string, unknown>) => {
			for (const [k, v] of Object.entries(props)) if (front[k] === undefined || front[k] === null || front[k] === '') front[k] = v;
		});
	}

	private confirm(heading: string, text: string, action: string, extra?: (el: HTMLElement) => void): Promise<boolean> {
		return new Promise<boolean>((resolve) =>
			new ConfirmModal(
				this.app,
				heading,
				(el) => {
					el.createEl('p', { text });
					extra?.(el);
				},
				action,
				resolve,
			).open(),
		);
	}
}


// Title parse and fetch. The HTML is never put in the DOM: regular expressions read the few tags that hold a title.
import { hostLabel, isSkipped } from './links';

const NAMED: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: ' ',
	ndash: '–',
	mdash: '—',
	hellip: '…',
	lsquo: '‘',
	rsquo: '’',
	ldquo: '“',
	rdquo: '”',
	laquo: '«',
	raquo: '»',
	middot: '·',
	bull: '•',
	copy: '©',
	reg: '®',
	trade: '™',
	euro: '€',
	pound: '£',
	times: '×',
	eacute: 'é',
	egrave: 'è',
	aacute: 'á',
	agrave: 'à',
	ouml: 'ö',
	uuml: 'ü',
	auml: 'ä',
	szlig: 'ß',
	ntilde: 'ñ',
	ccedil: 'ç',
	oacute: 'ó',
	iacute: 'í',
	uacute: 'ú',
};

/** Decodes HTML character references: named ones from a common list, and decimal and hex numbers. */
export function decodeEntities(s: string): string {
	return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (all, ref: string) => {
		if (ref[0] === '#') {
			const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
			if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return all;
			return String.fromCodePoint(code);
		}
		return NAMED[ref.toLowerCase()] ?? all;
	});
}

/** Removes tags, decodes references and joins white space. Long titles are cut at 200 characters. */
export function cleanTitle(raw: string): string {
	const text = decodeEntities(raw.replace(/<[^>]*>/g, ''))
		.replace(/\s+/g, ' ')
		.trim();
	return text.length > 200 ? `${text.slice(0, 199).trimEnd()}…` : text;
}

/** The attributes of one tag as a lower-case map. */
function attrs(tag: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const m of tag.matchAll(/([a-z_:][-a-z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) {
		// HTML keeps the first of two attributes with the same name.
		const key = m[1]!.toLowerCase();
		if (!(key in out)) out[key] = m[2] ?? m[3] ?? m[4] ?? '';
	}
	return out;
}

/** The content of a meta tag with property or name equal to key, or null. */
function metaContent(head: string, key: string): string | null {
	for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
		const a = attrs(m[0]);
		if ((a.property ?? a.name ?? '').toLowerCase() === key && a.content !== undefined) return a.content;
	}
	return null;
}

/** The plugin reads at most this many bytes of a page. Titles live in the head. */
export const MAX_HTML_BYTES = 512 * 1024;

/** The character set of a page, from the Content-Type header or a meta tag, or utf-8. */
export function charsetOf(bytes: Uint8Array, contentType: string): string {
	const fromHeader = /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType)?.[1];
	if (fromHeader) return fromHeader.toLowerCase();
	// windows-1252 maps each byte to one character, so the ASCII meta tag reads the same in any ASCII-based set.
	const head = new TextDecoder('windows-1252').decode(bytes.subarray(0, 4096));
	return (/<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(head)?.[1] ?? 'utf-8').toLowerCase();
}

/** Decodes the first MAX_HTML_BYTES of a page in its character set. An unknown set falls back to utf-8. */
export function decodeHtml(buf: ArrayBuffer, contentType: string): string {
	if (!buf || buf.byteLength === 0) return '';
	const bytes = new Uint8Array(buf, 0, Math.min(buf.byteLength, MAX_HTML_BYTES));
	let decoder: TextDecoder;
	try {
		decoder = new TextDecoder(charsetOf(bytes, contentType));
	} catch {
		decoder = new TextDecoder('utf-8');
	}
	return decoder.decode(bytes);
}

/** The parts of a page that the plugin reads. */
export interface PageInfo {
	title: string;
	site: string;
	description: string;
}

/** Reads og:title, then twitter:title, then the title tag. Returns an empty title when the page has none. */
export function parsePage(html: string): PageInfo {
	// Titles live in the head. 512 KB is enough and keeps a large page fast.
	const src = html.slice(0, 512 * 1024).replace(/<!--[\s\S]*?-->/g, '');
	const headEnd = src.search(/<\/head\s*>/i);
	const head = headEnd > 0 ? src.slice(0, headEnd) : src;
	const pick = (...vals: (string | null)[]) => {
		for (const v of vals) {
			const t = v === null ? '' : cleanTitle(v);
			if (t) return t;
		}
		return '';
	};
	const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(head)?.[1] ?? null;
	return {
		title: pick(metaContent(head, 'og:title'), metaContent(head, 'twitter:title'), titleTag),
		site: pick(metaContent(head, 'og:site_name'), metaContent(head, 'application-name')),
		description: pick(metaContent(head, 'og:description'), metaContent(head, 'description'), metaContent(head, 'twitter:description')),
	};
}

/**
 * The target of a meta refresh content value, by the parse of the HTML standard, or null.
 * The time comes first. "url=" is optional, and a quote around the URL is optional.
 */
export function refreshTarget(content: string): string | null {
	const m = /^[\t\n\f\r ]*[0-9]*(\.[0-9.]*)?/.exec(content)!;
	if (!/[0-9]/.test(m[0]) && m[1] === undefined) return null;
	let rest = content.slice(m[0].length);
	if (!/^(?:[\t\n\f\r ;,]|$)/.test(rest)) return null;
	rest = rest.replace(/^[\t\n\f\r ]*[;,]?[\t\n\f\r ]*/, '');
	const named = /^url[\t\n\f\r ]*=[\t\n\f\r ]*/i.exec(rest);
	if (named) rest = rest.slice(named[0].length);
	const quote = rest[0] === '"' || rest[0] === "'" ? rest[0] : '';
	if (quote) {
		rest = rest.slice(1);
		const close = rest.indexOf(quote);
		if (close >= 0) rest = rest.slice(0, close);
	}
	const target = rest.trim();
	return target || null;
}

/** Link relations whose href names an address of the page itself or a view of it. */
const SELF_RELS = /(?:^|\s)(?:canonical|alternate|shortlink)(?:\s|$)/i;
/** Meta keys whose content is the address of the page. */
const SELF_KEYS = new Set(['og:url', 'twitter:url', 'al:web:url', 'url']);

/**
 * The addresses that a page gives for itself: canonical and alternate links, og:url and similar meta tags,
 * the base href and a meta refresh target. The whole read part of the page counts, not only the head, so a
 * "</head>" string in a script hides nothing. Relative values resolve against url. Only http and https count.
 */
export function selfUrls(html: string, url: string): string[] {
	const src = html.slice(0, MAX_HTML_BYTES).replace(/<!--[\s\S]*?-->/g, '');
	const raw: string[] = [];
	// A quoted value can hold ">", so the tag ends at the first ">" outside quotes.
	for (const m of src.matchAll(/<(link|base|meta)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
		const a = attrs(m[0]);
		const tag = m[1]!.toLowerCase();
		if (tag === 'link' && SELF_RELS.test(a.rel ?? '') && a.href) raw.push(a.href);
		else if (tag === 'base' && a.href) raw.push(a.href);
		else if (tag === 'meta' && a.content) {
			const keys = [a.property, a.name, a.itemprop].map((k) => (k ?? '').toLowerCase());
			if (keys.some((k) => SELF_KEYS.has(k))) raw.push(a.content);
			if ((a['http-equiv'] ?? '').toLowerCase() === 'refresh') {
				const target = refreshTarget(decodeEntities(a.content));
				if (target) raw.push(target);
			}
		}
	}
	const out: string[] = [];
	for (const r of raw) {
		try {
			const u = new URL(decodeEntities(r.trim()), url);
			if (u.protocol === 'http:' || u.protocol === 'https:') out.push(u.href);
		} catch {
			// A value that is not a URL names no host.
		}
	}
	return out;
}

/**
 * True when the page names an address on the skip list or on a private network as its own.
 * Obsidian requestUrl follows redirects and does not give the final URL. This is the only sign of a redirect to such a host.
 */
export function pointsToSkipped(html: string, url: string, skipList: string): boolean {
	return selfUrls(html, url).some((u) => isSkipped(u, skipList));
}

/** Titles that bot walls, login walls and error pages show instead of the page. */
const WALLS = [
	/^just a moment(?:\.\.\.|\u2026)?$/i,
	/^attention required/i,
	/^access denied/i,
	/^access to this page has been denied/i,
	/^are you a robot/i,
	/^are you human/i,
	/^verify you are human/i,
	/^security check/i,
	/^checking your browser/i,
	/^please wait(?:\.\.\.|\u2026)?$/i,
	/^robot check/i,
	/^captcha/i,
	/^one more step/i,
	/^ddos-guard/i,
	/^403 forbidden/i,
	/^forbidden$/i,
	/^404 not found/i,
	/^not found$/i,
	/^page not found/i,
	/^error$/i,
	/^log ?in$/i,
	/^sign in$/i,
	/^too many requests/i,
	/^service unavailable/i,
];

/** True when a title is a bot wall, an error page or empty. */
export function isBotWall(title: string): boolean {
	const t = title.trim();
	return t === '' || WALLS.some((re) => re.test(t));
}

/** The answer of one request. */
export interface FetchResult {
	status: number;
	contentType: string;
	text: string;
}

/** Sends one GET request. main.ts gives Obsidian requestUrl; tests give a stub. */
export type Requester = (url: string) => Promise<FetchResult>;

/** The result of a title lookup. ok is false when the host name is the fallback. */
export interface TitleResult {
	title: string;
	ok: boolean;
	page: PageInfo | null;
	reason: 'ok' | 'timeout' | 'status' | 'not-html' | 'no-title' | 'bot-wall' | 'skipped-host' | 'error';
}

/** Rejects after ms milliseconds. The timer stops when the race ends. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
	let timer: number | undefined;
	const t = new Promise<never>((_, reject) => {
		timer = window.setTimeout(() => reject(new Error('timeout')), ms);
	});
	return Promise.race([p, t]).finally(() => window.clearTimeout(timer));
}

/**
 * Gets the page title of url, or the host name when the page fails, times out or shows a bot wall.
 * A page that names a skip-list or private address as its own gives no title, site or description.
 */
export async function fetchTitle(url: string, request: Requester, timeoutMs: number, skipList: string): Promise<TitleResult> {
	const fallback = (reason: TitleResult['reason'], page: PageInfo | null = null): TitleResult => ({ title: hostLabel(url), ok: false, page, reason });
	const ms = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 5000;
	let res: FetchResult;
	try {
		res = await withTimeout(request(url), ms);
	} catch (err) {
		return fallback(err instanceof Error && err.message === 'timeout' ? 'timeout' : 'error');
	}
	if (res.status < 200 || res.status >= 300) return fallback('status');
	if (res.contentType && !/html|xml/i.test(res.contentType)) return fallback('not-html');
	if (pointsToSkipped(res.text, url, skipList)) return fallback('skipped-host');
	const page = parsePage(res.text);
	if (!page.title) return fallback('no-title', page);
	if (isBotWall(page.title)) return fallback('bot-wall', page);
	return { title: page.title, ok: true, page, reason: 'ok' };
}

// Pure text logic of the paste handler and the two commands. No Obsidian imports, so tests run it directly.

/** One piece of a paste: a URL or the white space between two URLs. */
export type PastePart = { url: string } | { sep: string };

const URL_RE = /^https?:\/\/[^\s<>"'`]+$/i;
/** Characters that end a URL in running text but are rarely its last character. */
const TRAILING = /[.,;:!?)\]}'"]+$/;

/** True when s is one absolute http or https URL with a host. */
export function isUrl(s: string): boolean {
	if (!URL_RE.test(s)) return false;
	try {
		const u = new URL(s);
		return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.length > 0;
	} catch {
		return false;
	}
}

/**
 * Splits pasted text into URLs and the white space between them.
 * Returns null when the text holds anything that is not a URL, so a normal paste stays normal.
 */
export function splitUrls(text: string): PastePart[] | null {
	if (typeof text !== 'string') return null;
	const trimmed = text.trim();
	if (!trimmed) return null;
	const parts: PastePart[] = [];
	const lead = text.slice(0, text.indexOf(trimmed));
	if (lead) parts.push({ sep: lead });
	const pieces = trimmed.split(/(\s+)/);
	for (const p of pieces) {
		if (/^\s+$/.test(p)) parts.push({ sep: p });
		else {
			// A full stop or comma after a URL belongs to the sentence, as in findBareUrls.
			const url = trimUrl(p);
			if (!isUrl(url)) return null;
			parts.push({ url });
			if (url.length < p.length) parts.push({ sep: p.slice(url.length) });
		}
	}
	const tail = text.slice(text.indexOf(trimmed) + trimmed.length);
	if (tail) parts.push({ sep: tail });
	return parts;
}

/** The URLs of a split paste, in order. */
export function urlsOf(parts: PastePart[]): string[] {
	return parts.flatMap((p) => ('url' in p ? [p.url] : []));
}

/** Host name without "www.", the fallback link text. */
export function hostLabel(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./i, '');
	} catch {
		return url;
	}
}

/** Escapes the characters that would end or break the text part of a link. \\ [ ] keep the link whole, | keeps a table row whole, < > stop HTML. */
export function escapeLinkText(text: string): string {
	return text.replace(/[\\[\]|<>]/g, '\\$&');
}

/** The URL part of a Markdown link. A URL with spaces or unbalanced parentheses goes in angle brackets. */
export function linkTarget(url: string): string {
	let depth = 0;
	for (const c of url) {
		if (c === '(') depth++;
		else if (c === ')' && --depth < 0) break;
	}
	return depth !== 0 || /\s/.test(url) ? `<${url}>` : url;
}

/** The default link, [title](url). */
export function markdownLink(title: string, url: string): string {
	return `[${escapeLinkText(title)}](${linkTarget(url)})`;
}

/** True for loopback, private, link-local and single-label hosts. These never get a request, whatever the skip list says. */
export function isPrivateHost(host: string): boolean {
	const h = host.toLowerCase().replace(/^\[|\]$/g, '');
	// "::" first covers ::1, ::, IPv4-compatible (::7f00:1) and IPv4-mapped (::ffff:) addresses. 64:ff9b: is NAT64 of an IPv4 address.
	if (h.includes(':')) return h.startsWith('::') || /^f[cd][0-9a-f]{0,2}:/.test(h) || /^fe[89a-f][0-9a-f]?:/.test(h) || /^64:ff9b:/.test(h);
	const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
	if (v4) {
		const a = Number(v4[1]);
		const b = Number(v4[2]);
		// Also benchmark (198.18.0.0/15), multicast and reserved (224.0.0.0 and up) ranges.
		return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
	}
	return !h.includes('.') || h === 'localhost.localdomain' || h.endsWith('.localhost');
}

/**
 * True when the host of url matches a skip rule. A rule is a host ("localhost"), a suffix ("*.local"),
 * or an address prefix ("192.168."). Empty lines and lines that start with # are ignored.
 */
export function isSkipped(url: string, skipList: string): boolean {
	if (typeof url !== 'string') return true;
	let host: string;
	try {
		// A trailing dot names the same host ("localhost." is localhost), so it must not get past a rule.
		host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
	} catch {
		return true;
	}
	if (isPrivateHost(host)) return true;
	const list = typeof skipList === 'string' ? skipList.replace(/^\uFEFF/, '') : '';
	for (const raw of list.split(/\r?\n|,/)) {
		const rule = raw.trim().toLowerCase();
		if (!rule || rule.startsWith('#')) continue;
		if (rule.startsWith('*.')) {
			const base = rule.slice(2);
			if (host === base || host.endsWith(`.${base}`)) return true;
		} else if (rule.endsWith('.')) {
			if (host.startsWith(rule)) return true;
		} else if (host === rule) return true;
	}
	return false;
}

/** The fence marker of a line (``` or ~~~, 3 or more), or null. */
function fenceOf(line: string): string | null {
	const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
	return m ? m[1]! : null;
}

/** True when the offset is inside a fenced code block. A fence closes with the same character and at least the same length. */
export function inCodeFence(doc: string, offset: number): boolean {
	if (typeof doc !== 'string' || !Number.isFinite(offset) || offset < 0) return false;
	const lines = doc.slice(0, offset).replace(/^\uFEFF/, '').split('\n');
	let open: string | null = null;
	for (let i = 0; i < lines.length - 1; i++) {
		const f = fenceOf(lines[i]!);
		if (!f) continue;
		if (open === null) open = f;
		else if (f[0] === open[0] && f.length >= open.length && lines[i]!.trim() === f) open = null;
	}
	// The line of the offset itself: on an opening fence line the text after the marker is the info string.
	const cur = lines[lines.length - 1]!;
	if (open === null && fenceOf(cur)) return true;
	return open !== null;
}

/** True when column ch of line is inside inline code (a backtick run that a run of the same length closes). */
export function inInlineCode(line: string, ch: number): boolean {
	if (typeof line !== 'string' || !Number.isFinite(ch) || ch < 0) return false;
	let i = 0;
	while (i < line.length) {
		if (line[i] !== '`') {
			i++;
			continue;
		}
		let n = 0;
		while (line[i + n] === '`') n++;
		const tick = '`'.repeat(n);
		let j = i + n;
		let close = -1;
		while (j < line.length) {
			const k = line.indexOf(tick, j);
			if (k < 0) break;
			let m = 0;
			while (line[k + m] === '`') m++;
			if (m === n) {
				close = k;
				break;
			}
			j = k + m;
		}
		if (close < 0) return false;
		if (ch > i + n - 1 && ch <= close) return true;
		i = close + n;
	}
	return false;
}

/** True when the offset is in the front matter at the top of the note. A front matter without its closing line runs to the end. */
export function inFrontMatter(doc: string, offset: number): boolean {
	if (typeof doc !== 'string' || !Number.isFinite(offset) || offset < 0) return false;
	const bom = doc.startsWith('\uFEFF') ? 1 : 0;
	if (!/^---\r?\n/.test(doc.slice(bom))) return false;
	const close = /\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(doc.slice(bom + 3));
	const end = close ? bom + 3 + close.index + 1 : doc.length + 1;
	return offset >= bom + 3 && offset < end;
}

/** True when the offset is in a code block or in inline code. */
export function inCode(doc: string, offset: number): boolean {
	if (inCodeFence(doc, offset)) return true;
	const start = doc.lastIndexOf('\n', offset - 1) + 1;
	let end = doc.indexOf('\n', offset);
	if (end < 0) end = doc.length;
	return inInlineCode(doc.slice(start, end), offset - start);
}

/** What the paste handler does with one paste event. */
export interface PasteInput {
	text: string;
	/** True when text is selected. Core Obsidian then makes [selection](url) and the plugin stays out. */
	hasSelection: boolean;
	/** True after Ctrl+Shift+V or Cmd+Shift+V. */
	plain: boolean;
	/** True when the cursor is in a code block or inline code. */
	inCode: boolean;
	/** True when the cursor is in the front matter (properties). */
	inFrontMatter: boolean;
	enabled: boolean;
	skipList: string;
}

export type PasteDecision = { action: 'default'; reason: string } | { action: 'links'; parts: PastePart[]; fetch: string[] };

/** Decides what a paste does. Only a paste of URLs and white space, with nothing selected, outside code, changes. */
export function decidePaste(p: PasteInput): PasteDecision {
	if (!p.enabled) return { action: 'default', reason: 'off' };
	if (p.plain) return { action: 'default', reason: 'plain' };
	if (p.hasSelection) return { action: 'default', reason: 'selection' };
	if (p.inCode) return { action: 'default', reason: 'code' };
	if (p.inFrontMatter) return { action: 'default', reason: 'frontmatter' };
	const parts = splitUrls(p.text);
	if (!parts) return { action: 'default', reason: 'not-url' };
	const fetch = [...new Set(urlsOf(parts).filter((u) => !isSkipped(u, p.skipList)))];
	if (fetch.length === 0) return { action: 'default', reason: 'skipped' };
	return { action: 'links', parts, fetch };
}

/** A bare URL in a note: its offsets and text. */
export interface BareUrl {
	from: number;
	to: number;
	url: string;
}

/** Removes punctuation that ends a sentence after a URL. A closing parenthesis stays when the URL opened one. */
export function trimUrl(raw: string): string {
	let url = raw.replace(TRAILING, '');
	const opens = (raw.match(/\(/g) ?? []).length;
	while (url.length < raw.length && raw[url.length] === ')' && (url.match(/\)/g) ?? []).length < opens) url += ')';
	return url;
}

/** True when the URL at from is the target of a link, an autolink, a reference or the text of a link, so it is not bare. */
function isLinked(doc: string, from: number): boolean {
	const before = doc.slice(Math.max(0, from - 2), from);
	if (before.endsWith('](') || before.endsWith('<')) return true;
	const lineStart = doc.lastIndexOf('\n', from - 1) + 1;
	const head = doc.slice(lineStart, from);
	if (/^\s{0,3}\[[^\]]+\]:\s*$/.test(head)) return true;
	const open = head.lastIndexOf('[');
	return open >= 0 && head.indexOf(']', open) < 0;
}

/** Every bare URL of a note, outside code, links and front matter. */
export function findBareUrls(doc: string): BareUrl[] {
	if (typeof doc !== 'string' || !doc) return [];
	const out: BareUrl[] = [];
	let skipTo = 0;
	const fm = /^\uFEFF?---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(doc);
	if (fm) skipTo = fm[0].length;
	const re = /https?:\/\/[^\s<>"'`\]]+/gi;
	for (const m of doc.matchAll(re)) {
		const from = m.index;
		if (from < skipTo) continue;
		const prev = doc[from - 1];
		if (prev && /[\w/]/.test(prev)) continue;
		const url = trimUrl(m[0]);
		const to = from + url.length;
		if (!isUrl(url) || isLinked(doc, from) || inCode(doc, from)) continue;
		out.push({ from, to, url });
	}
	return out;
}

/** The bare URL at column ch of line, or null. */
export function urlAt(line: string, ch: number): BareUrl | null {
	for (const u of findBareUrls(line)) if (ch >= u.from && ch <= u.to) return u;
	return null;
}

/**
 * Where url is now in doc. First the expected offset, then the nearest bare copy.
 * Returns null when the user removed or changed it while the title loaded.
 */
export function locateUrl(doc: string, url: string, expected: number): number | null {
	if (typeof doc !== 'string' || typeof url !== 'string' || !url) return null;
	const target = Number.isFinite(expected) ? expected : 0;
	const fits = (at: number) => doc.startsWith(url, at) && !/[\w/]/.test(doc[at - 1] ?? ' ') && !/[^\s.,;:!?)]/.test(doc[at + url.length] ?? ' ') && doc.slice(at - 2, at) !== '](';
	if (target >= 0 && fits(target)) return target;
	let best: number | null = null;
	for (let at = doc.indexOf(url); at >= 0; at = doc.indexOf(url, at + 1)) {
		if (fits(at) && (best === null || Math.abs(at - target) < Math.abs(best - target))) best = at;
	}
	return best;
}

/** Text of the link that the plugin writes for a URL whose text equals the URL or its host name (Pro refresh). */
export interface LinkHit {
	from: number;
	to: number;
	text: string;
	url: string;
}

/** Markdown links whose text is the URL or the host name of the URL, outside code. */
export function findStaleLinks(doc: string): LinkHit[] {
	const out: LinkHit[] = [];
	// No lookbehind (iOS before 16.4 has none): a match after "!" is an image, so skip it and search again from the next character.
	const re = /\[([^\]\n]*)\]\((<[^>\n]+>|[^\s)]+(?:\([^\s)]*\)[^\s)]*)*)\)/g;
	for (let m = re.exec(doc); m; m = re.exec(doc)) {
		if (m.index > 0 && doc[m.index - 1] === '!') {
			re.lastIndex = m.index + 1;
			continue;
		}
		const url = m[2]!.replace(/^<|>$/g, '');
		const text = m[1]!.replace(/\\([[\]\\])/g, '$1');
		if (!isUrl(url) || inCode(doc, m.index)) continue;
		if (text === url || text === hostLabel(url) || text === '') out.push({ from: m.index, to: m.index + m[0].length, text, url });
	}
	return out;
}

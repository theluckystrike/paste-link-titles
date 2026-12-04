// Glue between the pure parts: offsets of a paste, title lookups with Pro rules, and the edits for one note.
import { findBareUrls, findStaleLinks, locateUrl, type PastePart } from './links';
import { applyRules, formatLink, nextRefNumber, today, type LinkStyle, type LinkValues, type TitleRule } from './format';
import { fetchTitle, type Requester, type TitleResult } from './title';

/** A URL of a paste and the offset where the paste put it. */
export interface PlacedUrl {
	url: string;
	at: number;
}

/** The offset of each URL after the paste text goes in at start. */
export function placeUrls(parts: PastePart[], start: number): PlacedUrl[] {
	const out: PlacedUrl[] = [];
	let at = start;
	for (const p of parts) {
		if ('url' in p) {
			out.push({ url: p.url, at });
			at += p.url.length;
		} else at += p.sep.length;
	}
	return out;
}

/** Runs fn on each item with at most limit calls at the same time. Results keep the order of items. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
	if (!Array.isArray(items) || items.length === 0) return [];
	const concurrency = Number.isFinite(limit) && limit >= 1 ? Math.floor(limit) : 1;
	const out: R[] = new Array<R>(items.length);
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const i = next++;
			out[i] = await fn(items[i]!);
		}
	};
	await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
	return out;
}

/** The options that change a link. pro is the state of isPro() at the time of the lookup. */
export interface LinkOptions {
	pro: boolean;
	rules: TitleRule[];
	style: LinkStyle;
	template: string;
	timeoutMs: number;
	/** The skip list. A page that names a host on it as its own address gives no title. */
	skipList: string;
}

/** A finished lookup: the values of the link and whether the page gave a real title. */
export interface Lookup {
	url: string;
	values: LinkValues;
	result: TitleResult;
}

/** Fetches the title of url and applies the Pro rules of its host. */
export async function lookup(url: string, request: Requester, o: LinkOptions): Promise<Lookup> {
	const result = await fetchTitle(url, request, o.timeoutMs, o.skipList);
	const title = result.ok && o.pro ? applyRules(result.title, url, o.rules) : result.title;
	return {
		url,
		result,
		values: { title, url, site: result.page?.site ?? '', description: result.page?.description ?? '', date: today() },
	};
}

/** One edit of a note, in offsets of the note before the edit. */
export interface Change {
	from: number;
	to: number;
	text: string;
}

/** Builds the edits that turn each placed URL into its link. A URL that moved or changed is left as it is. */
export function pasteChanges(doc: string, placed: PlacedUrl[], found: Map<string, Lookup>, o: LinkOptions): Change[] {
	const changes: Change[] = [];
	const footers: string[] = [];
	const taken = new Set<number>();
	let ref = nextRefNumber(doc);
	for (const p of placed) {
		const l = found.get(p.url);
		if (!l) continue;
		const at = locateUrl(doc, p.url, p.at);
		if (at === null || taken.has(at)) continue;
		taken.add(at);
		const link = formatLink(l.values, o.style, o.template, o.pro, ref);
		if (link.footer) {
			footers.push(link.footer);
			ref++;
		}
		changes.push({ from: at, to: at + p.url.length, text: link.inline });
	}
	return withFooters(doc, changes, footers);
}

/** Adds the reference lines at the end of the note. */
function withFooters(doc: string, changes: Change[], footers: string[]): Change[] {
	if (footers.length === 0) return changes;
	// After a reference line the new lines follow at once. After other text one empty line comes first.
	const last = doc.trimEnd().split(/\r?\n/).pop() ?? '';
	const nl = doc.endsWith('\n') ? '' : '\n';
	const lead = /^\s{0,3}\[[^\]]+\]:/.test(last) ? nl : `${nl}\n`;
	return [...changes, { from: doc.length, to: doc.length, text: lead + footers.join('\n') + '\n' }];
}

/** Edits for each bare URL of a note that has a lookup. filter limits the URLs, for example to real titles only. */
export function bareUrlChanges(doc: string, found: Map<string, Lookup>, o: LinkOptions, filter: (l: Lookup) => boolean = () => true): Change[] {
	const changes: Change[] = [];
	const footers: string[] = [];
	let ref = nextRefNumber(doc);
	for (const u of findBareUrls(doc)) {
		const l = found.get(u.url);
		if (!l || !filter(l)) continue;
		const link = formatLink(l.values, o.style, o.template, o.pro, ref);
		if (link.footer) {
			footers.push(link.footer);
			ref++;
		}
		changes.push({ from: u.from, to: u.to, text: link.inline });
	}
	return withFooters(doc, changes, footers);
}

/** Pro refresh. Edits for each link whose text is its URL or its host name, when the page now gives a real title. */
export function refreshChanges(doc: string, found: Map<string, Lookup>, o: LinkOptions): Change[] {
	const changes: Change[] = [];
	for (const h of findStaleLinks(doc)) {
		const l = found.get(h.url);
		if (!l?.result.ok) continue;
		changes.push({ from: h.from, to: h.to, text: formatLink(l.values, 'inline', '', o.pro, 0).inline });
	}
	return changes;
}

/** Applies edits to a string. The edits use offsets of the original string and must not overlap. */
export function applyChanges(doc: string, changes: Change[]): string {
	if (typeof doc !== 'string') return '';
	if (!Array.isArray(changes) || changes.length === 0) return doc;
	let out = doc;
	for (const c of [...changes].sort((a, b) => b.from - a.from)) out = out.slice(0, c.from) + c.text + out.slice(c.to);
	return out;
}

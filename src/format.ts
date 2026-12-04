// Pro title rules and link formats. Pure functions; main.ts passes isPro() in.
import { escapeLinkText, hostLabel, linkTarget, markdownLink } from './links';

/** One title rule: a host, a regular expression and its replacement. */
export interface TitleRule {
	host: string;
	find: RegExp;
	replace: string;
}

/**
 * Reads rules, one on each line, as "host | find | replace". The replace part can be empty.
 * "*" as the host matches every host. Lines with a bad expression are returned in errors.
 */
export function parseRules(text: string): { rules: TitleRule[]; errors: number[] } {
	if (typeof text !== 'string') return { rules: [], errors: [] };
	const rules: TitleRule[] = [];
	const errors: number[] = [];
	text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((line, i) => {
		const t = line.trim();
		if (!t || t.startsWith('#')) return;
		const parts = t.split('|');
		if (parts.length < 2) {
			errors.push(i + 1);
			return;
		}
		const host = parts[0]!.trim().toLowerCase().replace(/^www\./, '');
		const find = parts[1]!.trim();
		const replace = parts.slice(2).join('|').trim();
		try {
			rules.push({ host, find: new RegExp(find, 'giu'), replace });
		} catch {
			errors.push(i + 1);
		}
	});
	return { rules, errors };
}

function hostMatches(rule: string, url: string): boolean {
	if (rule === '*') return true;
	const host = hostLabel(url).toLowerCase();
	return host === rule || host.endsWith(`.${rule}`);
}

/** Applies each rule of the host of url, in order. A rule that empties the title is ignored. */
export function applyRules(title: string, url: string, rules: TitleRule[]): string {
	let out = title;
	for (const r of rules) {
		if (!hostMatches(r.host, url)) continue;
		r.find.lastIndex = 0;
		const next = out.replace(r.find, r.replace).replace(/\s+/g, ' ').trim();
		if (next) out = next;
	}
	return out;
}

export type LinkStyle = 'inline' | 'reference' | 'description' | 'custom';

/** The values that a link format can use. */
export interface LinkValues {
	title: string;
	url: string;
	site: string;
	description: string;
	date: string;
}

/** The text to put at the URL, and an optional reference line for the end of the note. */
export interface LinkText {
	inline: string;
	footer: string | null;
}

/** The next free reference number of a note, from [n]: lines. */
export function nextRefNumber(doc: string): number {
	if (typeof doc !== 'string' || !doc) return 1;
	let max = 0;
	for (const m of doc.replace(/^\uFEFF/, '').matchAll(/^\s{0,3}\[(\d+)\]:/gm)) max = Math.max(max, Number(m[1]));
	return max + 1;
}

/** Fills {title}, {site}, {url}, {date} and {description}. "\n" in the format is a new line. */
export function fillTemplate(template: string, v: LinkValues): string {
	return template.replace(/\\n/g, '\n').replace(/\{(title|site|url|date|description)\}/g, (_, k: keyof LinkValues) => {
		if (k === 'title') return escapeLinkText(v.title);
		if (k === 'url') return linkTarget(v.url);
		return v[k];
	});
}

/**
 * The link for one URL. Free users always get [title](url).
 * Pro users get the style from the settings. A reference link uses the next free number of the note.
 */
export function formatLink(v: LinkValues, style: LinkStyle, template: string, pro: boolean, refNumber: number): LinkText {
	if (!pro || style === 'inline') return { inline: markdownLink(v.title, v.url), footer: null };
	if (style === 'reference') return { inline: `[${escapeLinkText(v.title)}][${refNumber}]`, footer: `[${refNumber}]: ${linkTarget(v.url)}` };
	if (style === 'description') {
		const link = markdownLink(v.title, v.url);
		return { inline: v.description ? `${link}\n${v.description}` : link, footer: null };
	}
	const filled = template.trim() ? fillTemplate(template, v) : '';
	return { inline: filled || markdownLink(v.title, v.url), footer: null };
}

/** Today as YYYY-MM-DD in local time. */
export function today(now = new Date()): string {
	const d = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Front matter keys and values for Pro "Page details to properties". Empty values are left out. */
export function pageProperties(v: LinkValues): Record<string, string> {
	const out: Record<string, string> = { source: v.url };
	if (v.title) out.title = v.title;
	if (v.site) out.site = v.site;
	if (v.description) out.description = v.description;
	return out;
}

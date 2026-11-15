// The only network call for page titles. One GET to the URL that the user pasted or selected, with Obsidian requestUrl.
// No other service gets a request. The factory network gate audits this file (product.yaml network_user_hosts).
import { requestUrl } from 'obsidian';
import { MAX_HTML_BYTES, decodeHtml, type FetchResult } from './title';

/** The request for one page: its URL and the headers. */
interface PageRequest {
	pageUrl: string;
	pageHeaders: Record<string, string>;
}

/** Reads a header in any letter case. */
function header(headers: Record<string, string>, name: string): string {
	for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === name) return v;
	return '';
}

/** Sends one GET to url. It asks for the first 512 KB only and decodes at most that much of a 2xx HTML answer. */
export async function requestPage(url: string): Promise<FetchResult> {
	const r: PageRequest = { pageUrl: url, pageHeaders: { Accept: 'text/html,application/xhtml+xml', Range: `bytes=0-${MAX_HTML_BYTES - 1}` } };
	const res = await requestUrl({ url: r.pageUrl, method: 'GET', headers: r.pageHeaders, throw: false });
	const contentType = header(res.headers, 'content-type');
	const html = res.status >= 200 && res.status < 300 && (!contentType || /html|xml/i.test(contentType));
	return { status: res.status, contentType, text: html ? decodeHtml(res.arrayBuffer, contentType) : '' };
}

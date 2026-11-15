import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from 'obsidian-test-mocks/obsidian';
import PasteLinkTitlesPlugin from '../src/main';
import { bindPro, resetPro } from '../src/pro';
import manifest from '../manifest.json';

afterEach(() => resetPro());

async function setup(answer: boolean) {
	const app = App.createConfigured__({ files: { 'a.md': 'see https://a.com and https://b.org', 'b.md': 'https://c.net' } });
	const plugin = new PasteLinkTitlesPlugin(app as never, manifest as never);
	await plugin.loadSettings();
	bindPro({ isPro: () => true, onChange: () => () => undefined } as never);
	const request = vi.fn(async () => ({ status: 200, contentType: 'text/html', text: '<title>T</title>' }));
	plugin.request = request;
	const asked: string[] = [];
	(plugin as unknown as { confirm: (h: string, t: string) => Promise<boolean> }).confirm = async (_h, t) => {
		asked.push(t);
		asked.push(`calls=${request.mock.calls.length}`);
		return answer;
	};
	return { plugin, request, asked };
}

describe('D9 Pro folder batch', () => {
	it('sends 0 requests before the confirm and none after a cancel', async () => {
		const { plugin, request, asked } = await setup(false);
		await plugin.titlesInFolder();
		expect(asked[1]).toBe('calls=0');
		expect(asked[0]).toContain('3 bare URLs in 2 notes');
		expect(request).not.toHaveBeenCalled();
	});
	it('fetches after the confirm', async () => {
		const { plugin, request, asked } = await setup(true);
		await plugin.titlesInFolder();
		expect(asked[1]).toBe('calls=0');
		expect(request).toHaveBeenCalledTimes(3);
	});
});

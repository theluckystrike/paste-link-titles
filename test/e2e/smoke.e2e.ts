import { browser, expect } from '@wdio/globals';
import { obsidianPage } from 'wdio-obsidian-service';
import { lastNotice, pluginId, reloadPlugin } from './load';

describe(`${pluginId} smoke test`, function () {
	it('is enabled and reloads with no console errors', async function () {
		const state = await reloadPlugin(pluginId);
		expect(state).toEqual({ enabled: true, reloaded: true, errors: [] });
	});

	it('runs the note command with no request on a note without URLs', async function () {
		await obsidianPage.write('Smoke.md', 'one two three four five');
		await obsidianPage.openFile('Smoke.md');
		await browser.executeObsidianCommand(`${pluginId}:titles-in-note`);
		await browser.waitUntil(async () => (await lastNotice()) === 'This note has no bare links.', { timeout: 5000 });
	});
});

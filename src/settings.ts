import { PluginSettingTab, type Notice, type SettingDefinitionItem, type Setting } from 'obsidian';
import { sponsorsSettingItems, redrawKeepFocus, proNoticeKind, renderProValueCard } from './license/github-obsidian';
import { PRO_UI, isPro, proNotice } from './pro';
import type { LinkStyle } from './format';
import type PasteLinkTitlesPlugin from './main';

export interface PasteLinkTitlesSettings {
	/** Fetch titles when a URL is pasted. */
	enabled: boolean;
	/** Seconds before a fetch gives up and the host name is used. */
	timeoutSeconds: number;
	/** Hosts that never get a request. One rule on each line. */
	skipList: string;
	/** Pro: "host | find | replace" lines. */
	titleRules: string;
	/** Pro: the link style. */
	linkStyle: LinkStyle;
	/** Pro: the format of the custom style. */
	linkTemplate: string;
}

export const DEFAULT_SKIP_LIST = ['localhost', '127.0.0.1', '::1', '0.0.0.0', '*.local', '*.localhost', '*.internal', '*.lan', '*.home.arpa', '10.', '192.168.'].join('\n');

export const DEFAULT_SETTINGS: PasteLinkTitlesSettings = {
	enabled: true,
	timeoutSeconds: 5,
	skipList: DEFAULT_SKIP_LIST,
	titleRules: '',
	linkStyle: 'inline',
	linkTemplate: '[{title}]({url})',
};

/** Settings that only Pro uses. A free user sees the default; the stored value stays for the time Pro comes back. */
export const PRO_KEYS = ['titleRules', 'linkStyle', 'linkTemplate'] as const;
type ProKey = (typeof PRO_KEYS)[number];

/** First sentences of the Pro notices. */
export const PRO_LEADS = {
	titleRules: 'Title rules for each site are a Pro feature.',
	linkStyle: 'Link formats are a Pro feature.',
	linkTemplate: 'Link formats are a Pro feature.',
	batch: 'Folder batches are a Pro feature.',
	refresh: 'Title refresh is a Pro feature.',
	properties: 'Page details as properties are a Pro feature.',
} as const;

const STYLES: Record<LinkStyle, string> = {
	inline: 'Inline link',
	reference: 'Reference link',
	description: 'Link and description line',
	custom: 'Custom format',
};

/** Fills gaps and drops bad values from saved data, so old or hand-edited data.json never breaks the plugin. */
export function normalizeSettings(saved: Partial<PasteLinkTitlesSettings> | null | undefined): PasteLinkTitlesSettings {
	const s = saved && typeof saved === 'object' && !Array.isArray(saved) ? (saved as Record<string, unknown>) : {};
	const out = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
	for (const [key, def] of Object.entries(DEFAULT_SETTINGS)) {
		if (typeof s[key] === typeof def) out[key] = s[key];
	}
	const r = out as unknown as PasteLinkTitlesSettings;
	if (!(r.linkStyle in STYLES)) r.linkStyle = DEFAULT_SETTINGS.linkStyle;
	if (!Number.isFinite(r.timeoutSeconds) || r.timeoutSeconds < 1 || r.timeoutSeconds > 30) r.timeoutSeconds = DEFAULT_SETTINGS.timeoutSeconds;
	return r;
}

/** The value of a Pro setting in effect. Without Pro: the default. */
export function proValue<K extends ProKey>(settings: PasteLinkTitlesSettings, key: K, pro: boolean): PasteLinkTitlesSettings[K] {
	return pro ? settings[key] : DEFAULT_SETTINGS[key];
}

export class PasteLinkTitlesSettingTab extends PluginSettingTab {
	/** The last Pro notice of this tab. The same notice does not show again while it is open. */
	private notice: Notice | null = null;
	plugin: PasteLinkTitlesPlugin;

	constructor(app: ConstructorParameters<typeof PluginSettingTab>[0], plugin: PasteLinkTitlesPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return [
			{
				type: 'group',
				heading: 'Paste',
				items: [
					{
						name: 'Add titles when you paste a URL',
						desc: 'A pasted URL becomes a Markdown link with the page title. Ctrl+Shift+V or Cmd+Shift+V always pastes the plain URL.',
						control: { type: 'toggle', key: 'enabled', defaultValue: DEFAULT_SETTINGS.enabled },
					},
					{
						name: 'Time limit in seconds',
						desc: 'After this time the link gets the host name of the page.',
						control: { type: 'slider', key: 'timeoutSeconds', defaultValue: DEFAULT_SETTINGS.timeoutSeconds, min: 1, max: 30, step: 1 },
					},
					{
						name: 'Hosts to skip',
						desc: 'The plugin sends no request to these hosts. One rule on each line, a host, *.domain for a domain and its subdomains, or an address start such as 192.168.',
						control: { type: 'textarea', key: 'skipList', defaultValue: DEFAULT_SETTINGS.skipList, rows: 6 },
					},
				],
			},
			{
				type: 'group',
				heading: 'Pro',
				items: [
					{
						name: 'Title rules',
						desc: 'Pro. One rule on each line, host | find | replace. The find part is a regular expression, for example youtube.com | \\s-\\sYouTube$ |',
						control: { type: 'textarea', key: 'titleRules', defaultValue: '', placeholder: 'youtube.com | \\s-\\sYouTube$ |', rows: 4 },
					},
					{
						name: 'Link format',
						desc: 'Pro. Inline link, a numbered reference link, a link with a description line, or your own format.',
						control: { type: 'dropdown', key: 'linkStyle', defaultValue: DEFAULT_SETTINGS.linkStyle, options: { ...STYLES } },
					},
					{
						name: 'Custom format',
						desc: 'Pro. Used by the custom format. You can use {title}, {site}, {url}, {date} and {description}. Type \\n for a new line.',
						control: { type: 'text', key: 'linkTemplate', defaultValue: DEFAULT_SETTINGS.linkTemplate, placeholder: DEFAULT_SETTINGS.linkTemplate },
					},
					{
						name: 'Pro features',
						desc: isPro()
							? 'Pro is on. Title rules, link formats, folder batches, title refresh and page details as properties work.'
							: 'Free version adds titles on paste, for many URLs at once, with the two commands and the skip list. Pro adds the rows above and three commands.',
					},
				],
			},
			{
				name: 'Pro catalog value',
				visible: () => !this.plugin.pro || proNoticeKind(this.plugin.pro) === 'pitch',
				render: (setting: Setting) => {
					setting.settingEl.empty();
					renderProValueCard(setting.settingEl, {
						pluginId: 'paste-link-titles',
						surface: 'settings',
						detail: PRO_UI.proSummary,
						proFeatures: [
							'Per-site regex title cleanup rules',
							'Reference links, description lines, and custom templates',
							'Folder batch fetching, title refresh, and page properties',
						],
					});
				},
			},
			...(this.plugin.pro ? sponsorsSettingItems(this.plugin.pro, PRO_UI) : []),
		];
	}

	getControlValue(key: string): unknown {
		if ((PRO_KEYS as readonly string[]).includes(key) && !isPro()) return DEFAULT_SETTINGS[key as ProKey];
		return super.getControlValue(key);
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		if ((PRO_KEYS as readonly string[]).includes(key) && !isPro()) {
			// Free users can try the Pro settings. The notice shows what Pro adds and how to get it. Nothing is saved.
			if (!this.notice?.messageEl.isConnected) this.notice = proNotice(PRO_LEADS[key as ProKey]);
			redrawKeepFocus(this);
			return;
		}
		await super.setControlValue(key, value);
		this.plugin.settings = normalizeSettings(this.plugin.settings);
		this.update();
	}
}

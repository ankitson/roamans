// The plugin's settings, from `ankit.web-search.json` in the Pi's config folder (`pi-roam paths` says where): live, an
// edit counts as it is saved. The Pi's own file goes before the device policy's, key by key.

import {
	bool,
	contribute,
	type FacetHost,
	obj,
	opt,
	type PiRoamPrincipal,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { type ConfigState, configFile, defineConfigFile, type LayerRead } from "@earendil-works/pi-roam/v1/server";
import { webSearchPlugin } from "./plugin.ts";

export type WebSettings = {
	/** SearXNG's address; none: Exa alone searches. */
	readonly searxng: string | undefined;
	/** Whether what SearXNG or this server can't get is asked of Exa, which then sees the query or the address. */
	readonly exa: boolean;
};

const Settings = obj({ searxng: opt(str({ pattern: "^https?://[^?#@]+$", max: 500 })), exa: opt(bool()) });
type Written = Static<typeof Settings>;

const REPORTER = webSearchPlugin.id("settings");

export const SettingsFile = defineConfigFile({
	name: "ankit.web-search.json",
	format: "jsonc",
	schema: Settings,
	display: { "/searxng": "value", "/exa": "value" },
	reporters: [REPORTER],
});

/** The settings `state` gives; a file that can't be read just now counts as it last was. */
export function settingsOf({ layers }: Pick<ConfigState<Written, Written>, "layers">): WebSettings {
	const { searxng, exa = true } = { ...writtenIn(layers.admin), ...writtenIn(layers.pi) };
	return { searxng: searxng?.replace(/\/+$/, ""), exa };
}

function writtenIn(layer: LayerRead<Written>): Written {
	if (layer.kind === "absent") return {};
	return layer.kind === "read" ? layer.value : (layer.held?.value ?? {});
}

/** Says of every state of the file that it was taken: `pi-roam config check` waits for it. */
export function reportSettings(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, REPORTER, (own) => {
		const file = configFile(own, SettingsFile);
		own.on(own.follow(file.attach), ({ value: { generation } }) => {
			file.report({ generation, reporter: REPORTER, entries: [] });
		});
	});
}

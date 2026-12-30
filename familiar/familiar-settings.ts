// The plugin's settings, from `ankit.familiar.json` in the Pi's config folder (`pi-roam paths` says where): live, an edit
// counts as it is saved. The Pi's own file goes before the device policy's, key by key.
import { homedir } from "node:os";
import { join } from "node:path";
import {
	contribute,
	type FacetHost,
	obj,
	opt,
	type PiRoamPrincipal,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { type ConfigState, configFile, defineConfigFile, type LayerRead } from "@earendil-works/pi-roam/v1/server";
import { familiarPlugin } from "./plugin.ts";

/** Familiar's app, the session that relays Familiar, and the file with the token its wake-ups carry. None has a default. */
export type FamiliarSettings = {
	readonly appUrl: string | undefined;
	readonly session: SessionId | undefined;
	readonly tokenFile: string | undefined;
};

const Settings = obj({
	/** An origin alone: it goes into the page's CSP. */
	appUrl: opt(str({ pattern: "^https://[a-z0-9.-]+(:[0-9]+)?/?$", max: 300 })),
	session: opt(SessionId),
	tokenFile: opt(str({ min: 1, max: 1000 })),
});
type Written = Static<typeof Settings>;

const REPORTER = familiarPlugin.id("settings");

export const FamiliarFile = defineConfigFile({
	name: "ankit.familiar.json",
	format: "jsonc",
	schema: Settings,
	display: { "/appUrl": "value", "/session": "value", "/tokenFile": "value" },
	reporters: [REPORTER],
});

/** The settings `state` gives; a file that can't be read just now counts as it last was. */
export function settingsOf({ layers }: Pick<ConfigState<Written, Written>, "layers">): FamiliarSettings {
	const { appUrl, session, tokenFile } = { ...writtenIn(layers.admin), ...writtenIn(layers.pi) };
	return {
		appUrl: appUrl?.replace(/\/$/, ""),
		session,
		tokenFile: tokenFile?.startsWith("~/") ? join(homedir(), tokenFile.slice(2)) : tokenFile,
	};
}

function writtenIn(layer: LayerRead<Written>): Written {
	if (layer.kind === "absent") return {};
	return layer.kind === "read" ? layer.value : (layer.held?.value ?? {});
}

/** Says of every state of the file that it was taken: `pi-roam config check` waits for it. */
export function reportFamiliarSettings(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, REPORTER, (own) => {
		const file = configFile(own, FamiliarFile);
		own.on(own.follow(file.attach), ({ value: { generation } }) => {
			file.report({ generation, reporter: REPORTER, entries: [] });
		});
	});
}

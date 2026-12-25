// The plugin's settings, from `ankit.t3-watch.json` in the Pi's config folder (`pi-roam paths` says where): live, an edit
// counts as it is saved. The Pi's own file goes before the device policy's, key by key.
import { homedir } from "node:os";
import { join } from "node:path";
import {
	contribute,
	type FacetHost,
	obj,
	opt,
	type PiRoamPrincipal,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { type ConfigState, configFile, defineConfigFile, type LayerRead } from "@earendil-works/pi-roam/v1/server";
import { t3WatchPlugin } from "./plugin.ts";

/** Where T3 is, for this plugin and for people, and the file holding the token. */
export type T3Settings = { readonly apiUrl: string; readonly webUrl: string; readonly tokenFile: string };

const Url = str({ pattern: "^https?://[^/]", max: 500 });
const Settings = obj({ apiUrl: opt(Url), webUrl: opt(Url), tokenFile: opt(str({ min: 1, max: 1000 })) });
type Written = Static<typeof Settings>;

const REPORTER = t3WatchPlugin.id("settings");

export const T3WatchFile = defineConfigFile({
	name: "ankit.t3-watch.json",
	format: "jsonc",
	schema: Settings,
	display: { "/apiUrl": "value", "/webUrl": "value", "/tokenFile": "value" },
	reporters: [REPORTER],
});

/** What `written` sets, over the defaults: T3 on this machine, whose own address people get too while none is given. */
export function t3Settings(written: Written): T3Settings {
	const apiUrl = withoutSlash(written.apiUrl ?? "http://127.0.0.1:3773");
	return {
		apiUrl,
		webUrl: withoutSlash(written.webUrl ?? apiUrl),
		tokenFile: homeFile(written.tokenFile ?? "~/.config/pi/t3-watch-token"),
	};
}

/** The settings `state` gives; a file that can't be read just now counts as it last was. */
export function settingsOf({ layers }: Pick<ConfigState<Written, Written>, "layers">): T3Settings {
	return t3Settings({ ...writtenIn(layers.admin), ...writtenIn(layers.pi) });
}

function writtenIn(layer: LayerRead<Written>): Written {
	if (layer.kind === "absent") return {};
	return layer.kind === "read" ? layer.value : (layer.held?.value ?? {});
}

/** Says of every state of the file that it was taken: `pi-roam config check` waits for it. */
export function reportT3Settings(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, REPORTER, (own) => {
		const file = configFile(own, T3WatchFile);
		own.on(own.follow(file.attach), ({ value: { generation } }) => {
			file.report({ generation, reporter: REPORTER, entries: [] });
		});
	});
}

const withoutSlash = (url: string) => url.replace(/\/+$/, "");
const homeFile = (path: string) => (path.startsWith("~/") ? join(homedir(), path.slice(2)) : path);

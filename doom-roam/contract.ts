// Doom Roam's app, where its engines' pages are served, and what the owner's page asks the server.
import { arr, bool, method, obj, opt, Server, str } from "@earendil-works/pi-roam/v1";
import { doomRoamPlugin } from "./plugin.ts";

/** The full-page app (`ankit.doom-roam.app`). */
export const DoomRoamApp = doomRoamPlugin.app("app");

/** The engines' pages, each a folder of `engines/`: `<PLAY_PATH>/<key>/<engine>/<version>/index.html`. */
export const PLAY_PATH = doomRoamPlugin.route("play");

/**
 * Raise an engine's when a big file of its folder changes: browsers keep what is below it for good, and load it all anew.
 * For the pages' own scripts and styles, raise the number behind their names in its `index.html`, which is never kept.
 */
export const ENGINE_VERSIONS = { uzdoom: "2", doom3: "2" } as const;

export type Engine = keyof typeof ENGINE_VERSIONS;

/**
 * The cookie a browser sets on itself to have the Pi's whole page isolated (`isolation.ts`), so the engines' threads run
 * in a frame there too.
 */
export const ISOLATE_COOKIE = "ankit-doom-roam-isolate";

const Library = obj({
	/**
	 * The key in the pages' address. The browser itself asks for a page's many files and signs none of those requests in:
	 * the key stands for that. Made once and kept, so the browser finds the files it has at the same address.
	 */
	key: str(),
	/** Where games are looked for, as the owner wrote them, and whether each is a folder there is. */
	folders: arr(obj({ path: str(), found: bool() })),
	/** Whether an update of the plugin replaces the folder looked in, and leaves the games in it behind. */
	replaced: bool(),
	/** The games UZDoom plays: `tag` names the very file (another one, or a changed one, has another). `ultimate`: for a Doom with the
	 * fourth episode, the folder UZDoom keeps its saves in.
	 */
	wads: arr(obj({ name: str(), tag: str(), title: str(), at: str(), ultimate: opt(str()) })),
	/** The folder of Doom 3: BFG Edition; none found: absent. */
	doom3: opt(str()),
	/** The tag of the owner's own sound bank for UZDoom's music. */
	soundfont: opt(str()),
});

/** The owner's games. For the Pi's owner alone: they are the owner's own copies. */
export const DoomRoamLibrary = doomRoamPlugin.remote("library", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** Looks for the games anew. */
		look: method(obj({}), Library),
		/** Looks for them in `folders` from now on; none: in the usual one again. */
		lookIn: method(obj({ folders: arr(str({ max: 1000 }), { max: 20 }) }), Library),
	},
});

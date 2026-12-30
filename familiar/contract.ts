// Familiar's app in the Pi, where Familiar wakes its session, and what the owner's page asks the server.
import { method, nul, obj, Server, str, union } from "@earendil-works/pi-roam/v1";
import { familiarPlugin } from "./plugin.ts";

/** The full-page app (`ankit.familiar.app`). */
export const FamiliarApp = familiarPlugin.app("app");

/** Where Familiar posts its empty wake-up. */
export const WAKE_PATH = familiarPlugin.route("wake");

/** Where Familiar's own app is. For the Pi's owner alone, whose companion it is. */
export const FamiliarAddress = familiarPlugin.remote("address", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** Its app's address, as the settings have it now; `null`: none is set. */
		look: method(obj({}), obj({ appUrl: union([str(), nul()]) })),
	},
});

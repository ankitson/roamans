// The plugin's texts people read.
import { familiarPlugin } from "./plugin.ts";

export const messages = familiarPlugin.messages({
	en: {
		title: "Familiar",
		unset: "Set appUrl in ankit.familiar.json, in this Pi's config folder, to Familiar's https address.",
	},
});

// Doom Roam's texts people read.
import { doomRoamPlugin } from "./plugin.ts";

export const messages = doomRoamPlugin.messages({
	en: {
		title: "Doom Roam",
		intro: "Doom, Doom II and Doom 3 beside your chat, from your own copies.",
		doom3: "Doom 3: BFG Edition",
		doom3First:
			"The first start downloads about 800 MB, and each level about 100 MB more. This browser then keeps them.",
		freedoom1: "Freedoom: Phase 1",
		freedoom2: "Freedoom: Phase 2",
		free: "A free game, downloaded from its makers at the first play.",
		files: "Your files and mods…",
		filesHint: "Pick a WAD and mods in this browser. They stay in it.",
		bring: (count: number) => `Copy ${count} ${count === 1 ? "save" : "saves"} from Doom`,
		brought: "Copied",
		download: (count: number) => `Download ${count} ${count === 1 ? "save" : "saves"}`,
		downloadHint:
			"UZDoom's saved games in this browser, as one zip. On a Mac, UZDoom looks for its folders in Documents/UZDoom/Savegames.",
		here: "Play here",
		tab: "Open in a new tab",
		back: "Quit the game",
		folders: "Folders with your games",
		foldersHint:
			"On the machine this Pi runs on, one per line. WADs are found up to three folders deep, Doom 3 by its “base” folder. An .sf2 file there replaces UZDoom's music sounds.",
		look: "Look for games",
		replaced:
			"This folder belongs to the installed plugin: an update replaces it, and games in it are left behind. Name a folder of your own here instead.",
		missing: "Not a folder on that machine:",
		noneFound: "No games of yours found yet. Copy them into a folder below, or play Freedoom.",
		blocked: "This browser needs one change before it can play inside Pi.",
		blockedWhy:
			"The engines use threads, which Firefox allows only when Pi's whole page is isolated from other sites. While that is on, frames of other sites inside Pi (a live preview, say) may stay empty. It changes this browser only, and you can turn it off here.",
		turnOn: "Turn on and reload Pi",
		isOn: "Playing inside Pi is on in this browser.",
		turnOff: "Turn off and reload Pi",
		stillBlocked: "It is on, but this browser still allows no threads here. Open the game in a new tab instead.",
	},
});

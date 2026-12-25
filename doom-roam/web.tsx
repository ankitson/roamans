// Doom Roam on the page: the app, the tab beside a session's chat, its texts.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AutoAwesomeIcon, appView } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { DoomRoamApp } from "./contract.ts";
import { DoomRoamPane } from "./contract.web.ts";
import { DoomRoamScreen } from "./doom-roam-screen.tsx";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	appView(self, {
		id: DoomRoamApp,
		title: messages.message("title"),
		icon: AutoAwesomeIcon,
		component: DoomRoamScreen,
	});
	self.contribute(SessionParts, [
		// Kept mounted: drawing it again would end the game.
		sidePart({
			token: DoomRoamPane,
			title: messages.message("title"),
			icon: AutoAwesomeIcon,
			component: DoomRoamScreen,
			keepMounted: true,
		}),
	]);
	self.contribute(Translations, messages.translations);
});

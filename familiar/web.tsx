// Familiar on the page: the app, the tab beside a session's chat, its texts.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, NeurologyIcon } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { FamiliarApp } from "./contract.ts";
import { FamiliarPane } from "./contract.web.ts";
import { FamiliarScreen } from "./familiar-screen.tsx";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	appView(self, {
		id: FamiliarApp,
		title: messages.message("title"),
		icon: NeurologyIcon,
		component: FamiliarScreen,
	});
	self.contribute(SessionParts, [
		// Kept mounted: drawing it again would lose a message half written.
		sidePart({
			token: FamiliarPane,
			title: messages.message("title"),
			icon: NeurologyIcon,
			component: FamiliarScreen,
			keepMounted: true,
		}),
	]);
	self.contribute(Translations, messages.translations);
});

// Orbit on the page: the app and its texts.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AutoAwesomeIcon, appView } from "@earendil-works/pi-roam/v1/web";
import { OrbitApp } from "./contract.ts";
import { messages } from "./messages.ts";
import { OrbitAppView } from "./orbit-app.tsx";

export default defineFacet((_host, self) => {
	appView(self, { id: OrbitApp, title: messages.message("app"), icon: AutoAwesomeIcon, component: OrbitAppView });
	self.contribute(Translations, messages.translations);
});

// The plugin on the page: the composer's control, the defaults' setting and their texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { PiSettings } from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { CompactionControl } from "./compaction-control.tsx";
import { DefaultsSettingRow } from "./defaults-setting.tsx";
import { messages } from "./messages.ts";
import { earlyCompactionPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "footer", part: earlyCompactionPlugin.id("toggle"), component: CompactionControl });
	self.contribute(PiSettings, [
		{ slot: "this-pi", part: earlyCompactionPlugin.id("limit"), order: 20, component: DefaultsSettingRow },
	]);
	self.contribute(Translations, messages.translations);
});

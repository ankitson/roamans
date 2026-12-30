// The plugin on the page: the composer's switch, the limit's setting and their texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { PiSettings } from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { CompactionToggle } from "./compaction-toggle.tsx";
import { LimitSettingRow } from "./limit-setting.tsx";
import { messages } from "./messages.ts";
import { earlyCompactionPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "footer", part: earlyCompactionPlugin.id("toggle"), component: CompactionToggle });
	self.contribute(PiSettings, [
		{ slot: "this-pi", part: earlyCompactionPlugin.id("limit"), order: 20, component: LimitSettingRow },
	]);
	self.contribute(Translations, messages.translations);
});

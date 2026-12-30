// The plugin on the page: the composer's switch and its texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { CompactionToggle } from "./compaction-toggle.tsx";
import { messages } from "./messages.ts";
import { earlyCompactionPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "footer", part: earlyCompactionPlugin.id("toggle"), component: CompactionToggle });
	self.contribute(Translations, messages.translations);
});

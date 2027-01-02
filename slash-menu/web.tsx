// The plugin on the page: two more groups in the composer's `/` list, and their texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";
import { slashMenuPlugin } from "./plugin.ts";
import { SKILL_MENTION } from "./skill-mention.ts";
import { ToolsSource } from "./tools-source.tsx";

/** The trigger of Pi Roam's own `/` entries: one that matched other text would be left out. */
const SLASH = { character: "/", position: "start" } as const;

export default defineFacet((_host, self) => {
	composerPart(self, {
		slot: "suggestions",
		part: slashMenuPlugin.id("skills"),
		trigger: SLASH,
		completes: { kind: "mentions", types: [SKILL_MENTION] },
	});
	composerPart(self, {
		slot: "suggestions",
		part: slashMenuPlugin.id("tools"),
		trigger: SLASH,
		completes: { kind: "text", title: messages.message("tools"), source: ToolsSource },
	});
	self.contribute(Translations, messages.translations);
});

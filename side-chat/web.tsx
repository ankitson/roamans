// The plugin on the page: the composer's button, the command and their texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command } from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";
import { sideChatPlugin } from "./plugin.ts";
import { OpenSideChat, SideChatButton } from "./side-chat-button.tsx";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "footer", part: sideChatPlugin.id("button"), component: SideChatButton });
	command(self, OpenSideChat);
	self.contribute(Translations, messages.translations);
});

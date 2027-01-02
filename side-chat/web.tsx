// The plugin on the page: the composer's button, `/btw` & `/side` slash command, ⌘K command and their texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command } from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { SideChatSlashSource } from "./btw-completion.tsx";
import { messages } from "./messages.ts";
import { sideChatPlugin } from "./plugin.ts";
import { OpenSideChat, SideChatButton } from "./side-chat-button.tsx";

const SLASH = { character: "/", position: "start" } as const;

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "footer", part: sideChatPlugin.id("button"), component: SideChatButton });
	composerPart(self, {
		slot: "suggestions",
		part: sideChatPlugin.id("slash"),
		trigger: SLASH,
		completes: { kind: "text", title: messages.message("title"), source: SideChatSlashSource },
	});
	command(self, OpenSideChat);
	self.contribute(Translations, messages.translations);
});

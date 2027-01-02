// What the page asks a session's worker: a side chat, forked from one of the session's conversations.

import { method, obj, opt, Session, SessionId, str } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SAID_MAX } from "@earendil-works/pi-roam/v1/sessions";
import { sideChatPlugin } from "./plugin.ts";

/**
 * The side chats of session `session`, on its worker. The tick is named like the agent thing's Send, so whoever may
 * write to the session's agents may fork one (`admitBySessionAccess`).
 */
export const SideChat = sideChatPlugin.remote("side-chat", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/**
		 * Forks conversation `from` (left out: the main one) and sends the fork `prompt` as the caller (left out or blank:
		 * it waits for its first message). Answers the fork once it is a subagent of the session by `name` (left out: the
		 * next free `side-<n>`), so its tab can open.
		 */
		fork: method(
			obj({
				from: opt(ConversationKey),
				prompt: opt(str({ max: SAID_MAX })),
				name: opt(str({ min: 1, max: 200 })),
			}),
			obj({ conversation: ConversationKey, name: str() }),
		),
	},
	ticks: { send: { gives: ["fork"] } },
});

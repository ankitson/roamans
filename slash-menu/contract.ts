// The tools a conversation's agent has now, asked of the session's worker each time a `/` list opens.

import { arr, method, obj, oneOf, Session, SessionId, type Static, str } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { slashMenuPlugin } from "./plugin.ts";

/**
 * A tool, or a namespace of tools: `direct`, the model calls it itself; `namespace`, a group of tools its scripts can
 * call (code mode); `script`, one tool its scripts can call. `about` is the first sentence of its description.
 */
export const ToolRow = obj({ name: str(), kind: oneOf("direct", "namespace", "script"), about: str() });

/** A tool, or a namespace of tools (see `ToolRow`). */
export type ToolRow = Static<typeof ToolRow>;

/** The tools of one conversation, for whoever may read the session: its tick is the agent's own Read. */
export const SessionTools = slashMenuPlugin.remote("session-tools", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {},
	methods: { list: method(obj({}), arr(ToolRow)) },
	ticks: { read: { gives: ["list"] } },
});

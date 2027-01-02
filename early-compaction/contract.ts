// What a long conversation does, served by the server: this Pi's defaults (workers and everyone signed in read them,
// owners change them), and each session's conversations with settings of their own (its worker and the people let in on
// it read them, those who may configure its agent change them).

import {
	arr,
	bool,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { MAX_LIMIT_TOKENS, MIN_LIMIT_TOKENS } from "./compaction-limits.ts";
import { earlyCompactionPlugin } from "./plugin.ts";

/** A limit in tokens people may set. */
export const LimitTokens = int({ min: MIN_LIMIT_TOKENS, max: MAX_LIMIT_TOKENS });

export const DefaultMode = oneOf("compact", "handoff");
const OverrideMode = oneOf("inherit", "compact", "handoff");

export const MAX_INSTRUCTIONS_CHARS = 4_000;
export const HandoffInstructions = str({ max: MAX_INSTRUCTIONS_CHARS });

/** A change of this Pi's defaults: the fields given, `null` going back to the plugin's own. */
export const DefaultsChange = obj({
	tokens: opt(union([LimitTokens, nul()])),
	mode: opt(union([DefaultMode, nul()])),
	handoffInstructions: opt(union([HandoffInstructions, nul()])),
});

/** This Pi's defaults. */
export const CompactionLimit = earlyCompactionPlugin.remote("limit", {
	version: 2,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ owner: bool() }),
	state: { tokens: LimitTokens, mode: DefaultMode, handoffInstructions: HandoffInstructions },
	methods: {
		/** Owners only. */
		set: method(DefaultsChange),
	},
});

const OVERRIDES = {
	mode: OverrideMode,
	tokens: union([LimitTokens, nul()]),
	handoffInstructions: union([HandoffInstructions, nul()]),
};

/** A conversation with settings of its own. */
export const ConversationRow = obj({ conversation: ConversationKey, ...OVERRIDES });

/** A change of a conversation's settings: the fields given, `null` and `inherit` following the default again. */
export const ConversationChange = obj({
	conversation: ConversationKey,
	mode: opt(OVERRIDES.mode),
	tokens: opt(OVERRIDES.tokens),
	handoffInstructions: opt(OVERRIDES.handoffInstructions),
});

/** The settings of a session's conversations that have some of their own; any other goes by this Pi's defaults. */
export const ConversationHandoffs = earlyCompactionPlugin.remote("conversations", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({ configure: bool() }),
	state: { conversations: arr(ConversationRow) },
	methods: {
		/** With Configure on the session's agent. */
		set: method(ConversationChange),
	},
});

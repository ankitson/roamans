// The limit every conversation compacts at, one for this Pi: workers and everyone signed in read it, owners change it.

import { bool, int, method, nul, obj, Server, union } from "@earendil-works/pi-roam/v1";
import { MAX_LIMIT_TOKENS, MIN_LIMIT_TOKENS } from "./compaction-limits.ts";
import { earlyCompactionPlugin } from "./plugin.ts";

/** A limit in tokens an owner may set. */
export const LimitTokens = int({ min: MIN_LIMIT_TOKENS, max: MAX_LIMIT_TOKENS });

export const CompactionLimit = earlyCompactionPlugin.remote("limit", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ owner: bool() }),
	state: { tokens: LimitTokens },
	methods: {
		/** Owners only; `null` goes back to the default. */
		set: method(obj({ tokens: union([LimitTokens, nul()]) })),
	},
});

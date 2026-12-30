// The plugin on the server: the limit an owner set, kept across restarts.

import {
	type Admit,
	allow,
	constant,
	defineFacet,
	deny,
	forbidden,
	method,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	union,
} from "@earendil-works/pi-roam/v1";
import { callerKey, OwnerAccess } from "@earendil-works/pi-roam/v1/server";
import { COMPACT_AT_TOKENS } from "./compaction-limits.ts";
import { CompactionLimit, LimitTokens } from "./contract.ts";
import { earlyCompactionPlugin } from "./plugin.ts";

/** The owner's limit; without one the default counts, also when a later version changes it. */
const SavedLimit = earlyCompactionPlugin.document("limit", {
	schema: obj({ tokens: opt(LimitTokens) }),
	version: 1,
	initial: () => ({}),
	persist: true,
	checkpointWhen: () => true,
});

/** The saved limit, one for the server's life. */
const LimitStore = earlyCompactionPlugin.local("limit-store", {
	version: 1,
	params: {},
	members: {
		tokens: LimitTokens,
		set: method(obj({ tokens: union([LimitTokens, nul()]) })),
	},
});

const access: Admit<typeof CompactionLimit, PiRoamPrincipal> = (_params, principal, self) => {
	if (principal.kind === "server") return constant(allow({ owner: true }));
	if (principal.kind === "worker") return constant(allow({ owner: false }));
	if (principal.kind !== "person") return constant(deny("early-compaction: people and session workers only"));
	const { owner } = self.get(OwnerAccess, { callerKey: callerKey(principal) });
	return self.derive([owner], ([is]) => allow({ owner: is === true }));
};

export default defineFacet((host) => {
	host.serve(LimitStore, (_params, self) => {
		const saved = self.document(SavedLimit);
		return {
			tokens: self.derive([saved], ([{ tokens }]) => tokens ?? COMPACT_AT_TOKENS),
			set: async ({ tokens }, ctx) => {
				await saved.change((draft) => {
					if (tokens === null) delete draft.tokens;
					else draft.tokens = tokens;
				}, ctx);
				return null;
			},
		};
	});
	host.serve(
		CompactionLimit,
		(_params, _principal, { owner }, self) => {
			const store = self.get(LimitStore, {});
			return {
				tokens: store.tokens,
				set: (args, ctx) => {
					if (!owner) throw forbidden("early-compaction: only an owner of this Pi may change the limit");
					return store.set(args, ctx);
				},
			};
		},
		{ admit: access },
	);
});

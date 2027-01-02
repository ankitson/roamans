// The plugin on the server: this Pi's defaults as an owner set them and the conversations' own settings, kept across
// restarts.

import {
	type Admit,
	allow,
	constant,
	defineFacet,
	deny,
	forbidden,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	str,
} from "@earendil-works/pi-roam/v1";
import { callerKey, OwnerAccess } from "@earendil-works/pi-roam/v1/server";
import { COMPACT_AT_TOKENS } from "./compaction-limits.ts";
import type { ContextMode } from "./context-settings.ts";
import { CompactionLimit, DefaultMode, DefaultsChange, HandoffInstructions, LimitTokens } from "./contract.ts";
import { serveConversations } from "./conversation-store.ts";
import { earlyCompactionPlugin } from "./plugin.ts";

/** The owner's limit; without one the default counts, also when a later version changes it. */
const SavedLimit = earlyCompactionPlugin.document("limit", {
	schema: obj({ tokens: opt(LimitTokens) }),
	version: 1,
	initial: () => ({}),
	persist: true,
	checkpointWhen: () => true,
});

/** The owner's other defaults. Beside `SavedLimit`, whose stored form stays what versions before 0.4 read. */
const SavedHandoff = earlyCompactionPlugin.document("handoff", {
	schema: obj({ mode: opt(str<ContextMode>()), instructions: opt(str()) }),
	version: 1,
	initial: () => ({}),
	persist: true,
	checkpointWhen: () => true,
});

/** The saved defaults, one for the server's life. */
const LimitStore = earlyCompactionPlugin.local("limit-store", {
	version: 2,
	params: {},
	members: {
		tokens: LimitTokens,
		mode: DefaultMode,
		handoffInstructions: HandoffInstructions,
		set: method(DefaultsChange),
	},
});

const access: Admit<typeof CompactionLimit, PiRoamPrincipal> = (_params, principal, self) => {
	if (principal.kind === "server") return constant(allow({ owner: true }));
	if (principal.kind === "worker") return constant(allow({ owner: false }));
	if (principal.kind !== "person") return constant(deny("early-compaction: people and session workers only"));
	const { owner } = self.get(OwnerAccess, { callerKey: callerKey(principal) });
	return self.derive([owner], ([is]) => allow({ owner: is === true }));
};

export default defineFacet((host, facet) => {
	host.serve(LimitStore, (_params, self) => {
		const limit = self.document(SavedLimit);
		const handoff = self.document(SavedHandoff);
		return {
			tokens: self.derive([limit], ([{ tokens }]) => tokens ?? COMPACT_AT_TOKENS),
			mode: self.derive([handoff], ([{ mode }]) => mode ?? "compact"),
			handoffInstructions: self.derive([handoff], ([{ instructions }]) => instructions ?? ""),
			set: async ({ tokens, mode, handoffInstructions }, ctx) => {
				if (tokens !== undefined)
					await limit.change((draft) => {
						if (tokens === null) delete draft.tokens;
						else draft.tokens = tokens;
					}, ctx);
				if (mode !== undefined || handoffInstructions !== undefined)
					await handoff.change((draft) => {
						if (mode === null) delete draft.mode;
						else if (mode !== undefined) draft.mode = mode;
						if (handoffInstructions === undefined) return;
						const instructions = handoffInstructions?.trim();
						if (instructions) draft.instructions = instructions;
						else delete draft.instructions;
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
				mode: store.mode,
				handoffInstructions: store.handoffInstructions,
				set: (args, ctx) => {
					if (!owner) throw forbidden("early-compaction: only an owner of this Pi may change the defaults");
					return store.set(args, ctx);
				},
			};
		},
		{ admit: access },
	);
	serveConversations(host, facet);
});

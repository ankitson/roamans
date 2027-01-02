// The conversations' own settings on the server: a row for each conversation that has some, gone with its session.

import {
	type Admit,
	allow,
	constant,
	deny,
	eq,
	type FacetHost,
	type FacetSelf,
	forbidden,
	int,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { callerKey, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import type { ContextMode } from "./context-settings.ts";
import { ConversationChange, ConversationHandoffs, ConversationRow } from "./contract.ts";
import { earlyCompactionPlugin } from "./plugin.ts";

/** Far more than a session has with settings of their own. */
const MAX_ROWS = 1_000;

/** An absent column follows this Pi's default. Columns carry no bounds: `ConversationChange` checks what is written. */
const Conversations = earlyCompactionPlugin.table("conversations", {
	version: 1,
	columns: {
		session: SessionId,
		conversation: str<ConversationKey>(),
		mode: opt(str<ContextMode>()),
		tokens: opt(int()),
		instructions: opt(str()),
	},
	key: ["session", "conversation"],
});

const ConversationStore = earlyCompactionPlugin.local("conversation-store", {
	version: 1,
	params: {},
	members: {
		rows: queries(ConversationRow, { ofSession: obj({ session: SessionId }) }),
		set: method(obj({ session: SessionId, change: ConversationChange })),
		/** Safe to repeat. */
		forget: method(obj({ session: SessionId })),
	},
});

/** As `SessionAccess` lets people in on the session's agent: reading with any tick, changing with Configure. */
const access: Admit<typeof ConversationHandoffs, PiRoamPrincipal> = ({ session }, principal, self) => {
	if (principal.kind === "server") return constant(allow({ configure: true }));
	if (principal.kind === "worker")
		return constant(
			principal.session === session
				? allow({ configure: false })
				: deny("early-compaction: a session's worker reads only its own conversations"),
		);
	if (principal.kind !== "person") return constant(deny("early-compaction: people and session workers only"));
	const { answer } = self.get(SessionAccess, { session, callerKey: callerKey(principal) });
	return self.derive([answer], ([given]) =>
		given === null
			? deny("early-compaction: no access to this session")
			: allow({ configure: given.ticks.includes("configure") }),
	);
};

export function serveConversations(host: FacetHost<PiRoamPrincipal>, facet: FacetSelf): void {
	host.serve(ConversationStore, (_params, self) => {
		const rows = self.table(Conversations);
		return {
			rows: self.queries(
				rows,
				{
					map: ({ conversation, mode, tokens, instructions }) => ({
						conversation,
						mode: mode ?? ("inherit" as const),
						tokens: tokens ?? null,
						handoffInstructions: instructions ?? null,
					}),
					reads: ["conversation", "mode", "tokens", "instructions"],
				},
				{
					ofSession: ({ session }: { session: SessionId }) =>
						query(Conversations).where((row) => eq(row.session, session)),
				},
			),
			set: ({ session, change }, ctx) =>
				self.tx(async (tx) => {
					const { conversation } = change;
					const key = { session, conversation };
					const row = await tx.get(rows, key);
					const mode = change.mode === undefined ? row?.mode : change.mode === "inherit" ? undefined : change.mode;
					const tokens = change.tokens === undefined ? row?.tokens : (change.tokens ?? undefined);
					const said = change.handoffInstructions;
					const instructions = said === undefined ? row?.instructions : said?.trim() || undefined;
					if (mode === undefined && tokens === undefined && instructions === undefined) tx.delete(rows, key);
					else
						tx.put(rows, {
							...key,
							...(mode === undefined ? {} : { mode }),
							...(tokens === undefined ? {} : { tokens }),
							...(instructions === undefined ? {} : { instructions }),
						});
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(rows, (row) => eq(row.session, session));
					return null;
				}, ctx),
		};
	});
	host.serve(
		ConversationHandoffs,
		({ session }, _principal, { configure }, self) => {
			const store = self.get(ConversationStore, {});
			const rows = self.liveQuery(store.rows.ofSession, { session }, { first: MAX_ROWS });
			return {
				conversations: self.derive([rows], ([found]) => [...found.rows]),
				set: async (change, ctx) => {
					if (!configure)
						throw forbidden("early-compaction: changing a conversation needs Configure on its session's agent");
					await store.set({ session, change }, ctx);
					// A session removed meanwhile took its rows before this one came.
					const things = await ctx.get(Things, {});
					if ((await things.archivedOf({ workspaces: [session] }, ctx)).length === 0)
						await store.forget({ session }, ctx);
					return null;
				},
			};
		},
		{ admit: access },
	);
	facet.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(ConversationStore, {})).forget({ session }, ctx);
	});
}

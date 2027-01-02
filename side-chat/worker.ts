// The plugin on a session's worker: forks a conversation as the subagents plugin's spawn does (an anchor task owning
// the fork, then its row on the agent thing, so Pi Roam lists it and opens its tab), but without that plugin's carrier:
// the carrier is what reports a subagent's answer to the main agent, so a side chat reports nothing and costs the main
// agent no turn.

import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	defineFacet,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	type ConversationId,
	defineExtension,
	defineTask,
	type EntryId,
	LiveDoc,
	type Tx,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
	type SessionSettings as Settings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { Expansion } from "@earendil-works/pi-roam/v1/worker/mentions";
import { SideChat } from "./contract.ts";
import { sideChatPlugin } from "./plugin.ts";

/**
 * Owns a side chat's conversation: a background task of the conversation it was forked from, so that one's Stop and
 * idle waits never reach the side chat. It ends at once; its conversation stays.
 */
const Anchor = defineTask<null, { phase: "done" }, null>({
	name: sideChatPlugin.id("anchor"),
	version: 1,
	initial: () => ({ phase: "done" }),
	phases: {
		done: (_anchor, runtime, context) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context),
	},
	abort: (_anchor, runtime, context) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
});

export default defineFacet((host) => {
	contribute(host, sideChatPlugin.id("tasks"), (part) => {
		part.contribute(HarnessPlugins, [defineExtension({ name: sideChatPlugin.id("tasks"), tasks: [Anchor] })]);
	});
	/** The names given on this worker: two forks at once take two, before the first one's row is in the settings. */
	const given = new Set<string>();
	host.serve(
		SideChat,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			const worker = self.registry(WorkerRuntime).value.host;
			return {
				fork: async ({ from, prompt = "", name: asked }, ctx) => {
					const author = authorOf(ctx.principal);
					// A worker just started may still open its harness.
					const open = (await until(harness, (value) => value !== undefined, ctx))!;
					await open.ready(ctx);
					const known = await until(settings, (value) => value !== undefined, ctx);
					if (!known?.known || known.ended) throw forbidden("side-chat: this session's work ended");
					const agent = open.objects && withTicks(open.objects.agent, "spawn");
					if (agent === undefined) throw forbidden("side-chat: the session's agents may not add a conversation");

					const source = from ?? known.main;
					const { anchor, conversation, at } = await forked(open, conversationId(source), ctx);
					// A fork of another side chat or a subagent keeps its model and its tools; main's model is the default.
					const { model, tools } = (source !== known.main && known.conversations.get(source)) || {};
					const register = (name: string) =>
						worker.root(
							(as) =>
								agent.addAgent(
									{
										conversation,
										name,
										...(at === undefined ? {} : { forkedAt: at }),
										...(model === undefined ? {} : { model }),
										...(tools === undefined ? {} : { tools }),
									},
									as,
								),
							ctx,
						);
					const name = asked ?? freeName(settings.value, given);
					try {
						await register(name);
					} catch (error) {
						given.delete(name);
						// Never a conversation nobody can see, also when the caller is gone.
						await open.durable.abortTask(anchor, BACKGROUND_CONTEXT);
						throw error;
					}
					// Its row reached this worker: the harness applies its model and tools before its first request.
					await until(settings, (now) => now?.known === true && now.conversations.has(conversation), ctx);
					if (prompt.trim() !== "") {
						const expansion = await ctx.get(Expansion, {});
						await open.submit(
							conversation,
							{
								text: prompt,
								requestId: uuidv7(),
								author,
								// As in the composer: a text starting with `/` may name a prompt template.
								mentions: (deadline, context) =>
									expansion.expand({ conversation, text: prompt, mentions: [], deadline }, context),
							},
							ctx,
						);
					}
					return { conversation, name };
				},
			};
		},
		{ admit: admitBySessionAccess(SideChat) },
	);
});

/** The first `side-<n>` no subagent of the session has, archived ones included, added to those `given`. */
function freeName(settings: Settings | undefined | null, given: Set<string>): string {
	const taken = new Set(settings?.known ? [...settings.conversations.values()].map(({ name }) => name) : []);
	let n = 1;
	while (taken.has(`side-${n}`) || given.has(`side-${n}`)) n++;
	given.add(`side-${n}`);
	return `side-${n}`;
}

/** The person who asks: their name is on the side chat's first message. */
function authorOf(principal: PiRoamPrincipal | undefined) {
	if (principal?.kind !== "person") throw forbidden("side-chat: only a person opens a side chat");
	return { kind: "person", person: principal.person, name: principal.name } as const;
}

/** A fork of conversation `source` with its anchor, and the entry it reads up to (none: a fresh conversation). */
async function forked({ durable }: OpenHarness, source: ConversationId, context: Context) {
	if ((await durable.conversation(source, context)) === undefined)
		throw invalid("args", `side-chat: no conversation ${conversationKey(source)} here`);
	return durable.commit(async (tx) => {
		const at = await forkPoint(tx, source);
		const anchor = await tx.createTask(Anchor, null, {
			ownership: { kind: "conversation" },
			conversationId: source,
			background: true,
		});
		const ownership = { ownership: { kind: "task", taskId: anchor } } as const;
		const made =
			at === undefined ? await tx.createConversation(ownership) : await tx.forkConversation(source, at, ownership);
		return { anchor, conversation: conversationKey(made.id), at };
	}, context);
}

/**
 * The newest entry of `source` before its run under way, if any: a run's own entries may end in tool calls without
 * their results. Nothing yet: none.
 */
async function forkPoint(tx: Tx, source: ConversationId): Promise<EntryId | undefined> {
	// A run without a `first` has placed nothing yet.
	const first = (await tx.doc(LiveDoc, source)).run?.first;
	const before = first === undefined ? {} : { maxEntryId: (first - 1) as EntryId };
	return (await tx.scanEntries({ conversationId: source, ...before }, 1)).items[0]?.id;
}

// The plugin on a session's worker. For compaction it only gives Durable a limit: Durable compacts by itself, as a step
// of the run, so the run goes on after it, also when the worker restarts in between. Never compact from a plugin
// instead: a compaction asked for by hand is not a step of the run. For a handoff it only asks the agent, whose own
// `handoff` tool is such a step too; Durable's compaction near the window's end stays on behind it.
//
// A new worker knows no model and no settings. They have to be there when its first request is checked, or a chat whose
// worker stops between its turns would never compact early. Only prompt sections run before that check (hooks run after
// it), so a section without any text learns them.

import { type Context, contribute, defineFacet, until, withTicks } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type ModelId, type ProviderId, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import {
	type Agent,
	type Api,
	CompactionTask,
	type ConversationId,
	chord,
	defineExtension,
	type EntryRecord,
	GenerationTask,
	type HookApi,
	hook,
	type Message,
	type Model,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, HarnessSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { CompactionLimits } from "./compaction-limits.ts";
import { type ContextPlan, contextPlan, declinesCompaction, isDue } from "./context-plan.ts";
import { type ContextDefaults, resolveSettings } from "./context-settings.ts";
import { estimateMessages } from "./context-size.ts";
import { CompactionLimit, ConversationHandoffs } from "./contract.ts";
import { HANDOFF_TOOL, handoffReminder, withReminder } from "./handoff-reminder.ts";
import { earlyCompactionPlugin } from "./plugin.ts";

/** How many entries a hook reads at a time. */
const ENTRIES_PAGE = 200;

export default defineFacet((host) => {
	contribute(host, earlyCompactionPlugin.id("limits"), (part) => {
		const { session } = part.registry(WorkerRuntime).value;
		const limits = new CompactionLimits();
		const shared = part.get(CompactionLimit, {});
		const own = part.get(ConversationHandoffs, { session });
		// A limit changed while the worker runs counts from its next request on.
		part.on(shared.tokens, ({ value }) => limits.compactAt(value));

		/** What `conversation` goes by now: at the worker's start from the server, then as the server tells it. */
		const settingsOf = (conversation: ConversationId, context: Context): Promise<ContextDefaults> =>
			chord(async (ctx) => {
				const now = <T>(value: Parameters<typeof until<T>>[0]) => until(value, () => true, ctx);
				const [tokens, mode, handoffInstructions, conversations] = await Promise.all([
					now(shared.tokens),
					now(shared.mode),
					now(shared.handoffInstructions),
					now(own.conversations),
				]);
				const key = conversationKey(conversation);
				return resolveSettings(
					{ tokens, mode, handoffInstructions },
					conversations.find((row) => row.conversation === key),
				);
			}, context);

		/** The context window of a model this session's agents may use, from the server. */
		const contextWindow = (provider: string, model: string, context: Context) =>
			chord(async (ctx) => {
				const models = withTicks(await ctx.get(SessionModels, { workspace: session, agents: "own" }), "worker");
				if (models === undefined) throw new Error("early-compaction: the session's models can't be read");
				// Durable's ids of a model are its provider thing's and the model's own.
				const args = { provider: provider as ProviderId, model: model as ModelId };
				return ((await models.definition(args, ctx)) as Model<Api>).contextWindow;
			}, context);

		/** The plan of a hook's conversation, its model's key and its settings; `undefined` without a model. */
		const planNow = async (api: HookApi, context: Context) => {
			const agent = await api.agent(context);
			const { model } = agent;
			const used = model && api.models.getModel(model.provider, model.modelId);
			if (model === undefined || used === undefined) return undefined;
			const key = `${model.provider}/${model.modelId}`;
			const settings = await settingsOf(api.conversationId, context);
			return {
				key,
				contextWindow: used.contextWindow,
				settings,
				plan: planOf(agent, key, used.contextWindow, settings),
			};
		};

		part.contribute(HarnessSettings, { compaction: { modelOverrides: limits.modelOverrides } });
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: earlyCompactionPlugin.id("models"),
				sections: [
					{
						key: "early-compaction",
						// If this fails, Durable reports it and this one request keeps the limit the harness has.
						render: async ({ agent, conversationId }, context) => {
							const { model } = agent;
							if (model === undefined) return undefined;
							const key = `${model.provider}/${model.modelId}`;
							const [settings, window] = await Promise.all([
								settingsOf(conversationId, context),
								limits.windowOf(key) ?? contextWindow(model.provider, model.modelId, context),
							]);
							const { kind } = planOf(agent, key, window, settings);
							limits.hold(conversationId, key, kind === "compact" ? settings.tokens : undefined);
							limits.learn(key, window);
							return undefined;
						},
					},
				],
				hooks: [
					hook(GenerationTask, {
						beforeRequest: async ({ messages }, api, context) => {
							const now = await planNow(api, context);
							if (now === undefined) return undefined;
							// Follows a window changed since, for the requests after this one.
							limits.learn(now.key, now.contextWindow);
							const { plan, settings } = now;
							if (plan.kind !== "handoff") return undefined;
							const tokens = estimateMessages(messages);
							if (!isDue(plan, tokens)) return undefined;
							const reminder = handoffReminder(tokens, plan.handoffAt, settings.handoffInstructions);
							return { messages: withReminder(messages, reminder, api.now()) };
						},
						onRunEnd: (_end, api) => limits.release(api.conversationId),
					}),
					hook(CompactionTask, {
						beforeCompact: async ({ reason, entries, firstKept }, api, context) => {
							// One asked for by hand, or after a request that didn't fit, is never too early.
							if (reason !== "threshold") return undefined;
							const now = await planNow(api, context);
							if (now === undefined || now.plan.kind === "off") return undefined;
							const tokens = estimateMessages(await contextMessages(entries, firstKept, api, context));
							return declinesCompaction(now.plan, limits.limitOf(now.key), tokens)
								? { kind: "decline" }
								: undefined;
						},
					}),
				],
			}),
		]);
	});
});

function planOf(agent: Agent, key: string, contextWindow: number, settings: ContextDefaults): ContextPlan {
	const offersHandoff = agent.tools.some(({ name }) => name === HANDOFF_TOOL);
	return contextPlan(agent.compaction, { key, contextWindow }, settings, offersHandoff);
}

/** The context's messages while a compaction is about to replace `entries`: theirs and those from `firstKept` on. */
async function contextMessages(
	entries: readonly EntryRecord[],
	firstKept: EntryRecord["id"],
	api: HookApi,
	context: Context,
): Promise<Message[]> {
	const replaced = new Set(entries.map(({ id }) => id));
	const kept: EntryRecord[] = [];
	let cursor: Parameters<HookApi["entries"]>[2];
	do {
		const page = await api.entries({ minEntryId: firstKept, order: "ascending" }, ENTRIES_PAGE, cursor, context);
		// An earlier summary comes after what it kept, but is at the head of the context.
		kept.push(...page.items.filter(({ id }) => !replaced.has(id)));
		cursor = page.next;
	} while (cursor !== undefined);
	return [...entries, ...kept].flatMap(({ model }) => model ?? []);
}

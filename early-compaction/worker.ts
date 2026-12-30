// The plugin on a session's worker. It only gives Durable a limit: Durable compacts by itself, as a step of the run, so
// the run goes on after it, also when the worker restarts in between. Never compact from a plugin instead: a compaction
// asked for by hand is not a step of the run.
//
// A new worker knows no model. The limit has to be there when its first request is checked, or a chat whose worker stops
// between its turns would never compact early. Only prompt sections run before that check (hooks run after it), so a
// section without any text learns the model.

import { type Context, contribute, defineFacet, withTicks } from "@earendil-works/pi-roam/v1";
import { type ModelId, type ProviderId, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import {
	type Api,
	chord,
	defineExtension,
	GenerationTask,
	hook,
	type Model,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, HarnessSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { CompactionLimits } from "./compaction-limits.ts";
import { earlyCompactionPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	contribute(host, earlyCompactionPlugin.id("limits"), (part) => {
		const { session } = part.registry(WorkerRuntime).value;
		const limits = new CompactionLimits();

		/** The context window of a model this session's agents may use, from the server. */
		const contextWindow = (provider: string, model: string, context: Context) =>
			chord(async (ctx) => {
				const models = withTicks(await ctx.get(SessionModels, { workspace: session, agents: "own" }), "worker");
				if (models === undefined) throw new Error("early-compaction: the session's models can't be read");
				// Durable's ids of a model are its provider thing's and the model's own.
				const args = { provider: provider as ProviderId, model: model as ModelId };
				return ((await models.definition(args, ctx)) as Model<Api>).contextWindow;
			}, context);

		part.contribute(HarnessSettings, { compaction: { modelOverrides: limits.modelOverrides } });
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: earlyCompactionPlugin.id("models"),
				sections: [
					{
						key: "early-compaction",
						// If this fails, Durable reports it and this one request keeps Durable's own limit.
						render: async ({ agent: { model } }, context) => {
							if (model === undefined) return undefined;
							const key = `${model.provider}/${model.modelId}`;
							if (!limits.knows(key))
								limits.learn(key, await contextWindow(model.provider, model.modelId, context));
							return undefined;
						},
					},
				],
				hooks: [
					hook(GenerationTask, {
						// Follows a window changed since, for the requests after this one.
						beforeRequest: async (_request, api, context) => {
							const { model } = await api.agent(context);
							const used = model && api.models.getModel(model.provider, model.modelId);
							if (model && used) limits.learn(`${model.provider}/${model.modelId}`, used.contextWindow);
							return undefined;
						},
					}),
				],
			}),
		]);
	});
});

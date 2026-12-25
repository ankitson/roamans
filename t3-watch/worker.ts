// The plugin on a session's worker: `t3_watch`, `t3_unwatch` and `t3_list_watches`, offered to the main agent directly,
// since their descriptions tell it how to work with T3 Code threads. A wake-up goes to the main conversation, so
// subagents don't get them.

import { arr, contribute, defineFacet, described, int, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { chord, defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { ListedWatch, SessionWatches, T3ThreadId, WatchAnswer, WatchLabel } from "./own.ts";
import { t3WatchPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	contribute(host, t3WatchPlugin.id("tools"), (part) => {
		part.contribute(HarnessPlugins, [
			defineExtension({ name: t3WatchPlugin.id("agent"), tools: [watchTool(), unwatchTool(), listTool()] }),
		]);
	});
});

const ThreadArg = described(T3ThreadId, "The T3 thread's id, as mcp__t3__t3_thread_launch answers it.");

function watchTool() {
	return defineTool({
		name: "t3_watch",
		direct: true,
		scope: "main",
		description:
			"Be woken when a T3 Code thread finishes or needs input. To hand work to T3 Code: start a thread with " +
			"mcp__t3__t3_thread_launch (or send one more work with mcp__t3__t3_thread_send), call t3_watch with its threadId, " +
			"then end your turn. A message from T3 Code starts your next turn when the thread completes, fails or is " +
			"stopped, or waits for an answer. Then read the result with mcp__t3__t3_thread_read. Never poll with " +
			"t3_thread_wait, t3_thread_read, sleep or a loop. Watch each thread you launch; several can run at once. " +
			"The mcp__t3__ tools are called from code mode. If the thread finished already, the answer says so " +
			"(watching: false) and no message follows.",
		parameters: obj({
			threadId: ThreadArg,
			environmentId: opt(
				described(
					str({ min: 1, max: 200 }),
					"The thread's T3 environment, if you know it. Only this server's own environment can be watched.",
				),
			),
			label: opt(described(WatchLabel, "What you call the task, in a few words: the wake-up names it.")),
		}),
		structuredOutputSchema: WatchAnswer,
		// Watching again only replaces the watch, so a restart may run it twice.
		replay: "safe",
		execute: async (fields, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(SessionWatches, {})).watch(fields, ctx), context)),
	});
}

function unwatchTool() {
	return defineTool({
		name: "t3_unwatch",
		direct: true,
		scope: "main",
		description:
			"Stop watching a T3 Code thread: no more wake-ups come from it. The thread itself goes on. A watch ends by " +
			"itself when its thread finishes.",
		parameters: obj({ threadId: ThreadArg }),
		structuredOutputSchema: obj({ removed: int() }),
		replay: "safe",
		execute: async ({ threadId }, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(SessionWatches, {})).unwatch({ threadId }, ctx), context)),
	});
}

function listTool() {
	return defineTool({
		name: "t3_list_watches",
		direct: true,
		scope: "main",
		description:
			"List the T3 Code threads this session watches, each with its last seen status and its link. For an overview " +
			"the user asks for, not for polling: wake-ups come by themselves.",
		parameters: obj({}),
		structuredOutputSchema: obj({ watches: arr(ListedWatch) }),
		replay: "safe",
		execute: async (_args, _api, context) =>
			answered({ watches: await chord(async (ctx) => (await ctx.get(SessionWatches, {})).list({}, ctx), context) }),
	});
}

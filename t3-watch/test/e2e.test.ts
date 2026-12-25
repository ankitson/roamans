// The plugin on a real Pi Roam server with real session workers, a scripted model and a stand-in T3: the agent calls
// t3_watch and ends its turn, and T3's news starts its next turns, across a server restart, once each.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { request, run, snapshot } from "./snapshots.ts";
import { type StandInT3, standInT3 } from "./stand-in-t3.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let t: TestServer;
let t3: StandInT3;
let folder: string;
let owner: PagePerson;

beforeEach(async () => {
	t3 = await standInT3();
	folder = await mkdtemp(join(tmpdir(), "t3-watch-e2e-"));
	const tokenFile = join(folder, "token");
	await writeFile(tokenFile, t3.token);
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	// Read live, so a running server takes it.
	const settings = { apiUrl: t3.url, webUrl: "https://t3.example", tokenFile };
	await writeFile(join(t.dataDir, "ankit.t3-watch.json"), JSON.stringify(settings));
	await (await t.host.registry(ServerRuntime, context)).value.config.reconcile(context);
	owner = await machineOwner(t, context);
});
afterEach(async () => {
	try {
		await t?.close(context);
	} finally {
		await t3.close();
		await rm(folder, { recursive: true, force: true });
	}
});

it("wakes the agent when its thread needs input and when it finishes, also after a restart", async () => {
	t3.threads.set("thread-1", snapshot([run(1, "running")]));
	const watching = callAnswer("t3_watch", { threadId: "thread-1", label: "Fix CI" });
	const session = await sessionAnswering([watching, "Waiting.", "Asked the user.", "All done."]);
	await send(session, "Hand it to T3.");
	assert.match(toolResults(await answer(session, "Waiting.")).join(), /"watching":true,"status":"working"/);

	t3.threads.set("thread-1", snapshot([run(1, "waiting")], { runtimeRequests: [request("q1", "user_input")] }));
	assert.match(wakes(await answer(session, "Asked the user.")).join(), /"Fix CI" needs input/);

	t = await t.restart(context);
	t3.threads.set("thread-1", snapshot([run(1, "completed")]));
	const [asked, finished, ...more] = wakes(await answer(session, "All done."));
	assert.match(asked!, /needs input/);
	assert.match(finished!, /"Fix CI" completed\. .*t3_thread_read[\s\S]*https:\/\/t3\.example\/env-1\/thread-1/);
	assert.deepEqual(more, []);

	// The watch is over: T3 is left alone.
	const asks = t3.asked.length;
	await new Promise((resolve) => setTimeout(resolve, 6_000));
	assert.equal(t3.asked.length, asks);
});

it("answers a finished thread at once, and lists and ends watches", async () => {
	t3.threads.set("fast", snapshot([run(1, "completed")]));
	t3.threads.set("slow", snapshot([run(1, "running")]));
	const session = await sessionAnswering([
		callAnswer("t3_watch", { threadId: "fast" }),
		callAnswer("codemode", { code: 'return await tools.t3_watch({ threadId: "slow", label: "Slow" });' }),
		callAnswer("t3_list_watches", {}),
		callAnswer("t3_unwatch", { threadId: "slow" }),
		callAnswer("t3_list_watches", {}),
		callAnswer("t3_watch", { threadId: "nowhere" }),
		"All done.",
	]);
	await send(session, "Go.");
	const view = await answer(session, "All done.");
	const [fast, slow, listed, ended, none, refused] = toolResults(view);
	assert.match(fast!, /"watching":false,"status":"completed"/);
	assert.match(slow!, /working/);
	assert.match(listed!, /"threadId":"slow","label":"Slow","status":"working"/);
	assert.match(ended!, /"removed":1/);
	assert.match(none!, /"watches":\[\]/);
	assert.match(refused!, /T3 has no thread nowhere/);
	assert.deepEqual(wakes(view), []);
});

/** A session below Pi whose model gives the answers `script`, one per request. */
async function sessionAnswering(script: readonly string[]): Promise<SessionId> {
	const by = { kind: "person", person: owner.person } as const;
	const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script }, context);
	const input = { model: { provider, model: ids.model("faux-1"), thinking: "off" } as const };
	return asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		return sessionOf(
			(await makeWorkspace(things, SessionWorkspace, { workspace: pi, name: "Orchestrator", input, by }, ctx))
				.workspace,
		);
	});
}

/** Sends the owner's `text` to `session`. */
function send(session: SessionId, text: string): Promise<unknown> {
	return asOwner(async (ctx) =>
		withTicks(await mainOf(session, ctx), "send")!.submit(
			{ parts: [text], whenBusy: "steer", requestId: uuidv7() },
			ctx,
		),
	);
}

/** `session`'s main conversation once its agent answered `text`. */
function answer(session: SessionId, text: string): Promise<ConversationView> {
	return asOwner(async (ctx) => {
		const read = withTicks(await mainOf(session, ctx), "read")!;
		const says = (view: unknown) =>
			(view as ConversationView | null)?.entries.some(
				(entry) => entry.kind === "pi.assistant" && textOf(entry) === text,
			);
		return (await until(read.view, (view) => says(view) === true, within(`"${text}"`, ctx))) as ConversationView;
	});
}

async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

/** The inputs of `view` this plugin sent, as T3 Code. */
function wakes(view: ConversationView): string[] {
	const sent = view.entries.filter((entry) => inputAuthor(entry)?.kind === "plugin");
	for (const entry of sent)
		assert.deepEqual(inputAuthor(entry), { kind: "plugin", plugin: "ankit.t3-watch", name: "T3 Code" });
	return sent.map(textOf);
}

const toolResults = (view: ConversationView) =>
	view.entries.filter((entry) => entry.kind === "pi.tool-result").map(textOf);

/** The text the model reads or wrote in `entry`. */
function textOf(entry: ConversationView["entries"][number]): string {
	const content = entry.model?.[0]?.content ?? "";
	if (typeof content === "string") return content;
	return content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

const asServer = <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> => t.host.root(fn, context);

async function asOwner<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(owner, context)).root(fn, context);
}

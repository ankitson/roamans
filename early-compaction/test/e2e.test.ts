// The plugin on a real Pi Roam server with real session workers and a model with a 1M window from models.json. Durable
// alone would compact it at 984K.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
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
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { CompatibleKind, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { makeWorkspace, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { CompactionLimit, ConversationHandoffs } from "../contract.ts";
import { type StandInModel, standInModel } from "./stand-in-model.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
/** About 30K tokens: more than a compaction keeps as it is, so the turns before it can be summarized. */
const LONG = "word ".repeat(24_000);

let t: TestServer;
let model: StandInModel;
let owner: PagePerson;
let session: SessionId;

beforeEach(async () => {
	model = await standInModel();
	t = await testServer({ plugins: [ROOT] }, context);
	const definition = { id: "vendor/million", contextWindow: 1_000_000, maxTokens: 128_000 };
	const provider = { baseUrl: model.baseUrl, api: "openai-completions", apiKey: "none", models: [definition] };
	await writeFile(join(t.dataDir, "models.json"), JSON.stringify({ providers: { gateway: provider } }));
	await (await t.host.registry(ServerRuntime, context)).value.config.reconcile(context);
	owner = await machineOwner(t, context);
	session = await newSession();
});
afterEach(async () => {
	try {
		await t?.close(context);
	} finally {
		await model.close();
	}
});

it("compacts at 200K on a resumed worker's first request, turn after turn", async () => {
	model.answers.push({ text: "One.", tokens: 30_000 }, { text: "Two.", tokens: 250_000 });
	await send(`first ${LONG}`);
	await answered("One.");
	await workerStopped();
	await send(`second ${LONG}`);
	await answered("Two.");
	await workerStopped();
	assert.deepEqual(kinds(), ["agent", "agent"]);

	// The new worker's first request would have 250K: it waits for the summary, then the run answers.
	model.answers.push({ text: "Three.", tokens: 31_000 });
	await send("third");
	const view = await answered("Three.");
	assert.deepEqual(kinds(), ["agent", "agent", "summary", "agent"]);
	const resumed = model.requests.at(-1)!.body;
	assert.match(resumed, /THE SUMMARY/);
	assert.doesNotMatch(resumed, /first word/);
	assert.match(resumed, /third/);
	assert.equal(view.entries.filter(({ kind }) => kind === "pi.compaction").length, 1);

	// The compacted conversation goes on in the next worker, below the limit.
	await workerStopped();
	model.answers.push({ text: "Four.", tokens: 32_000 });
	await send("fourth");
	await answered("Four.");
	assert.deepEqual(kinds().slice(4), ["agent"]);
	assert.match(model.requests.at(-1)!.body, /THE SUMMARY/);
	assert.deepEqual(t.errors, []);
});

it("compacts at the limit an owner sets, in a running worker and after a restart", async () => {
	await asOwner(async (ctx) => {
		const limit = await ctx.get(CompactionLimit, {});
		assert.equal(await until(limit.tokens, () => true, within("the limit", ctx)), 200_000);
		await limit.set({ tokens: 400_000 }, ctx);
		await assert.rejects(limit.set({ tokens: 99_999 }, ctx));
	});
	model.answers.push({ text: "One.", tokens: 30_000 }, { text: "Two.", tokens: 250_000 });
	await send(`first ${LONG}`);
	await answered("One.");
	await send(`second ${LONG}`);
	await answered("Two.");

	// Saved: after a restart, a new worker's first request goes past the default limit.
	t = await t.restart(context);
	model.answers.push({ text: "Three.", tokens: 251_000 });
	await send("third");
	await answered("Three.");
	assert.deepEqual(kinds(), ["agent", "agent", "agent"]);

	// The worker still runs, and its next request is above the new limit.
	assert.ok((await t.workers(context))[session]);
	await asOwner(async (ctx) => (await ctx.get(CompactionLimit, {})).set({ tokens: null }, ctx));
	model.answers.push({ text: "Four.", tokens: 31_000 });
	await send("fourth");
	await answered("Four.");
	assert.deepEqual(kinds().slice(3), ["summary", "agent"]);
	assert.deepEqual(t.errors, []);
});

it("asks for a handoff in place of an early compaction, and goes on in the fresh context", async () => {
	await asOwner(async (ctx) =>
		(await ctx.get(CompactionLimit, {})).set({ mode: "handoff", handoffInstructions: "List the branches." }, ctx),
	);
	model.answers.push({ text: "One.", tokens: 30_000 }, { text: "Two.", tokens: 250_000 });
	await send(`first ${LONG}`);
	await answered("One.");
	await send(`second ${LONG}`);
	await answered("Two.");
	assert.deepEqual(reminded(), [false, false]);

	// The defaults are saved, and a new worker's first request goes by them.
	t = await t.restart(context);
	model.answers.push({ script: 'return "step done";', tokens: 251_000 });
	model.answers.push({ handoff: "THE NOTE", tokens: 252_000 }, { text: "Fresh.", tokens: 20_000 });
	await send("third");
	const view = await answered("Fresh.");
	assert.deepEqual(kinds(), ["agent", "agent", "agent", "agent", "agent"]);
	assert.deepEqual(reminded(), [false, false, true, true, false]);
	// After a person's message and after a tool's result alike, it is the request's last message.
	for (const [at, before] of [
		[2, "user"],
		[3, "tool"],
	] as const) {
		const messages = messagesOf(at);
		assert.deepEqual(
			messages.slice(-2).map(({ role }) => role),
			[before, "user"],
		);
		const reminder = JSON.stringify(messages.at(-1));
		assert.match(reminder, /about 25\dK tokens, past its handoff threshold of 200K/);
		assert.match(reminder, /The user has enabled automatic handoff/);
		assert.match(reminder, /List the branches\./);
	}
	// Sent, never stored: all before it stays as it was.
	assert.deepEqual(messagesOf(3).slice(0, messagesOf(2).length - 1), messagesOf(2).slice(0, -1));
	const fresh = model.requests[4]!.body;
	assert.match(fresh, /THE NOTE/);
	assert.doesNotMatch(fresh, /first word/);
	assert.equal(view.entries.filter(({ kind }) => kind === "pi.compaction").length, 0);

	model.answers.push({ text: "Four.", tokens: 21_000 });
	await send("fourth");
	await answered("Four.");
	assert.equal(reminded().at(-1), false);
	assert.match(model.requests.at(-1)!.body, /THE NOTE/);
	assert.deepEqual(t.errors, []);
});

it("still compacts near the window's end when the agent doesn't hand off", async () => {
	await asOwner(async (ctx) => (await ctx.get(CompactionLimit, {})).set({ mode: "handoff" }, ctx));
	model.answers.push({ text: "One.", tokens: 30_000 }, { text: "Two.", tokens: 940_000 });
	await send(`first ${LONG}`);
	await answered("One.");
	await send(`second ${LONG}`);
	await answered("Two.");
	model.answers.push({ text: "Three.", tokens: 990_000 });
	await send("third");
	await answered("Three.");
	assert.deepEqual(kinds(), ["agent", "agent", "agent"]);
	assert.deepEqual(reminded(), [false, false, true]);

	// Above the window less Durable's reserve: the request waits for the summary, and nothing is long any more.
	model.answers.push({ text: "Four.", tokens: 31_000 });
	await send("fourth");
	await answered("Four.");
	assert.deepEqual(kinds().slice(3), ["summary", "agent"]);
	assert.match(model.requests.at(-1)!.body, /THE SUMMARY/);
	assert.equal(reminded().at(-1), false);
	assert.deepEqual(t.errors, []);
});

it("goes by a conversation's own mode and limit, and by neither while it is off", async () => {
	const own = (change: { mode?: "inherit" | "compact" | "handoff"; tokens?: number | null }) =>
		asOwner(async (ctx) => {
			const handoffs = await ctx.get(ConversationHandoffs, { session });
			await handoffs.set({ conversation: await mainKey(ctx), ...change }, ctx);
			return until(handoffs.conversations, () => true, within("the conversations", ctx));
		});
	const compaction = (enabled: boolean) =>
		asOwner(async (ctx) => {
			const conversation = await mainKey(ctx);
			const agent = withTicks(await agentOf(ctx), "configure")!;
			await agent.setCompaction({ conversation, compaction: { enabled } }, ctx);
		});
	await assert.rejects(own({ tokens: 99_999 }));
	assert.partialDeepStrictEqual(await own({ mode: "handoff", tokens: 100_000 }), [
		{ mode: "handoff", tokens: 100_000 },
	]);
	model.answers.push({ text: "One.", tokens: 30_000 }, { text: "Two.", tokens: 150_000 });
	await send(`first ${LONG}`);
	await answered("One.");
	await send(`second ${LONG}`);
	await answered("Two.");
	model.answers.push({ text: "Three.", tokens: 151_000 });
	await send("third");
	await answered("Three.");

	await compaction(false);
	model.answers.push({ text: "Four.", tokens: 152_000 });
	await send("fourth");
	await answered("Four.");
	assert.deepEqual(reminded(), [false, false, true, false]);

	// On again, and compacting: at its own 100K, not at this Pi's 200K.
	await compaction(true);
	await own({ mode: "compact" });
	model.answers.push({ text: "Five.", tokens: 31_000 });
	await send("fifth");
	await answered("Five.");
	assert.deepEqual(kinds(), ["agent", "agent", "agent", "agent", "summary", "agent"]);

	assert.deepEqual(await own({ mode: "inherit", tokens: null }), []);
	assert.deepEqual(t.errors, []);
});

it("lets only those who may configure a session change its conversations, and forgets them with it", async () => {
	const viewer = await person(t, { name: "Vera", in: [session as unknown as WorkspaceId], role: "viewer" }, context);
	const stranger = await person(t, { name: "Sven" }, context);
	const conversation = await asOwner(mainKey);
	const change = { conversation, mode: "handoff", handoffInstructions: " List the branches. " } as const;
	const row = { conversation, mode: "handoff", tokens: null, handoffInstructions: "List the branches." };
	await asOwner(async (ctx) => (await ctx.get(ConversationHandoffs, { session })).set(change, ctx));

	const rows = async (ctx: Ctx<PiRoamPrincipal>) => {
		const { conversations } = await ctx.get(ConversationHandoffs, { session });
		return until(conversations, () => true, within("the conversations", ctx));
	};
	await as(viewer, async (ctx) => {
		assert.deepEqual(await rows(ctx), [row]);
		await assert.rejects((await ctx.get(ConversationHandoffs, { session })).set(change, ctx), /Configure/);
		await assert.rejects((await ctx.get(CompactionLimit, {})).set({ mode: "handoff" }, ctx), /only an owner/);
	});
	await assert.rejects(as(stranger, rows), /no access to this session/);

	const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	await asOwner(async (ctx) => {
		const move = withTicks(await ctx.get(Workspace, { workspace: pi }), "move")!;
		await move.removeWorkspace({ workspace: session as unknown as WorkspaceId }, ctx);
	});
	await asServer(async (ctx) => {
		const { conversations } = await ctx.get(ConversationHandoffs, { session });
		await until(conversations, (left) => left.length === 0, within("the removal", ctx));
	});
});

it("declines the compaction a subagent's lower limit starts", async () => {
	await asOwner(async (ctx) => {
		await (await ctx.get(CompactionLimit, {})).set({ tokens: 100_000 }, ctx);
		const handoffs = await ctx.get(ConversationHandoffs, { session });
		await handoffs.set({ conversation: await mainKey(ctx), mode: "handoff", tokens: 400_000 }, ctx);
	});
	const gate = Promise.withResolvers<void>();
	model.subagent = {
		is: (body) => body.includes("SUBTASK") && !body.includes("word word"),
		gate: gate.promise,
		answer: { text: "Sub done.", tokens: 10_000 },
	};
	const spawn = 'await tools.pi__subagents__tools__spawn({ name: "helper", task: "SUBTASK" }); return "spawned";';
	model.answers.push({ text: "One.", tokens: 30_000 }, { script: spawn, tokens: 180_000 });
	model.answers.push({ text: "Spawned.", tokens: 180_100 }, { text: "Three.", tokens: 180_200 });
	await send(`first ${LONG}`);
	await answered("One.");
	await send(`second ${LONG}`);
	await answered("Spawned.");
	while (!kinds().includes("subagent")) await new Promise((resolve) => setTimeout(resolve, 50));

	// The subagent runs, so the harness compacts this model at 100K. The main conversation has 180K and a limit of 400K.
	await send("third");
	await answered("Three.");
	model.answers.push({ text: "All done.", tokens: 180_300 });
	gate.resolve();
	await answered("All done.");
	assert.ok(!kinds().includes("summary"));
	assert.ok(!reminded().includes(true));
	assert.deepEqual(t.errors, []);
});

const interruptions = {
	"the server restarts": async () => {
		t = await t.restart(context);
	},
	"the worker is killed": async () => {
		const worker = (await t.workers(context))[session]!;
		assert.ok("pid" in worker);
		process.kill(worker.pid, "SIGKILL");
	},
};
for (const [what, interrupt] of Object.entries(interruptions))
	it(`goes on with a task when ${what} during its compaction`, async () => {
		model.answers.push({ text: "One.", tokens: 30_000 });
		await send(`first ${LONG}`);
		await answered("One.");

		const gate = Promise.withResolvers<void>();
		model.summaryGate = gate.promise;
		model.answers.push({ script: 'return "tool ran";', tokens: 250_000 }, { text: "Task done.", tokens: 31_000 });
		await send(`second ${LONG}`);
		while (!kinds().includes("summary")) await new Promise((resolve) => setTimeout(resolve, 50));
		await interrupt();
		gate.resolve();

		// Nobody sends anything: the task ends by itself, with its tool's result.
		const view = await answered("Task done.");
		const last = model.requests.at(-1)!.body;
		assert.match(last, /THE SUMMARY/);
		assert.match(last, /tool ran/);
		assert.equal(kinds().filter((kind) => kind === "agent").length, 3);
		assert.equal(view.entries.filter(({ kind }) => kind === "pi.compaction").length, 1);
	});

const kinds = () => model.requests.map(({ kind }) => kind);

/** Which requests asked for a handoff. */
const reminded = () => model.requests.map(({ body }) => body.includes("enabled automatic handoff"));

/** The messages of request `at`, as the endpoint got them. */
const messagesOf = (at: number) =>
	(JSON.parse(model.requests[at]!.body) as { messages: { role: string; content: unknown }[] }).messages;

/** A session below Pi on the 1M model. */
function newSession(): Promise<SessionId> {
	const by = { kind: "person", person: owner.person } as const;
	return asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const kept = await ctx.get(ThingsList, { workspace: pi, kind: CompatibleKind.name, from: "here" });
		const [row] = (await until(kept.list, (list) => list.rows.length > 0, within("the provider", ctx))).rows;
		const provider = row!.thing as unknown as ProviderId;
		const input = { model: { provider, model: ids.model("vendor/million"), thinking: "off" } as const };
		const made = await makeWorkspace(things, SessionWorkspace, { workspace: pi, name: "Long chat", input, by }, ctx);
		return sessionOf(made.workspace);
	});
}

/** Waits until the session's idle worker process stopped: the next send starts a new one. */
async function workerStopped(): Promise<void> {
	while ((await t.workers(context))[session] !== undefined) await new Promise((resolve) => setTimeout(resolve, 50));
}

/** Sends the owner's `text`. */
function send(text: string): Promise<unknown> {
	return asOwner(async (ctx) =>
		withTicks(await mainOf(ctx), "send")!.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx),
	);
}

/** The conversation once its agent answered `text`. */
function answered(text: string): Promise<ConversationView> {
	return asOwner(async (ctx) => {
		const read = withTicks(await mainOf(ctx), "read")!;
		const says = (view: unknown) =>
			(view as ConversationView | null)?.entries.some(
				(entry) => entry.kind === "pi.assistant" && JSON.stringify(entry.model).includes(`"${text}"`),
			) === true;
		return (await until(read.view, says, within(`"${text}"`, ctx))) as ConversationView;
	});
}

async function agentOf(ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	return ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
}

async function mainKey(ctx: Ctx<PiRoamPrincipal>) {
	const agent = await agentOf(ctx);
	return (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
}

async function mainOf(ctx: Ctx<PiRoamPrincipal>) {
	return ctx.get(AgentConversation, { session, conversation: await mainKey(ctx) });
}

const asServer = <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> => t.host.root(fn, context);

const asOwner = <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> => as(owner, fn);

async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	const client = await t.client(who, context);
	try {
		return await client.root(fn, context);
	} finally {
		await client.close?.(context);
	}
}

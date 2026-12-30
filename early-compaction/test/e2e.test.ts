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
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { CompatibleKind, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { makeWorkspace, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { CompactionLimit } from "../contract.ts";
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

async function mainOf(ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

const asServer = <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> => t.host.root(fn, context);

async function asOwner<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	const client = await t.client(owner, context);
	try {
		return await client.root(fn, context);
	} finally {
		await client.close?.(context);
	}
}

// The import on a real Pi Roam server with real session workers, and a stand-in model that must stay unasked.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type KindName,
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
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { CompatibleKind, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	AgentKind,
	SessionDefaultsKind,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { type Tally, ThreadImport } from "../contract.ts";
import type { ImportThread } from "../format.ts";
import { longTalk, thread, writeBundle } from "./bundle.ts";
import { type StandInModel, standInModel } from "./stand-in-model.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let t: TestServer;
let model: StandInModel;
let owner: PagePerson;
let folder: string;

beforeEach(async () => {
	model = await standInModel();
	t = await testServer({ plugins: [ROOT] }, context);
	const definition = { id: "vendor/tea", contextWindow: 200_000, maxTokens: 8_000 };
	const provider = { baseUrl: model.baseUrl, api: "openai-completions", apiKey: "none", models: [definition] };
	await writeFile(join(t.dataDir, "models.json"), JSON.stringify({ providers: { gateway: provider } }));
	await (await t.host.registry(ServerRuntime, context)).value.config.reconcile(context);
	owner = await machineOwner(t, context);
	folder = join(t.dataDir, "bundle");
	await pickDefaultModel();
});
afterEach(async () => {
	try {
		await t?.close(context);
	} finally {
		await model.close();
	}
});

it("makes a thread a session with its history, once, that goes on with a model", async () => {
	const home = join(t.dataDir, "kitchen");
	await mkdir(home);
	const project = { title: "Kitchen", folder: home };
	await write([thread("one", { project, folder: home }), thread("two", { project, state: "settled" })]);

	const found = await check();
	assert.deepEqual([found.threads, found.known, found.archived, found.newProjects], [2, 0, 1, ["Kitchen"]]);
	assert.deepEqual(
		(await rowsIn(await piOf())).filter(({ kind }) => kind === Project.name),
		[],
	);

	const done = await run();
	assert.deepEqual(done.failures, []);
	const { user, texts, thinking, calls, results, images, notices } = done.counts;
	// One result more per thread than its file has: the cut-off call's.
	assert.deepEqual(
		{ user, texts, thinking, calls, results, images, notices },
		{ user: 4, texts: 4, thinking: 2, calls: 6, results: 6, images: 4, notices: 2 },
	);
	const [kitchen] = (await rowsIn(await piOf())).filter(({ kind }) => kind === Project.name);
	assert.equal(kitchen!.name, "Kitchen");
	const sessions = (await rowsIn(kitchen!.workspace)).filter(({ kind }) => kind === SessionWorkspace.name);
	assert.deepEqual(
		sessions.map(({ name }) => name),
		["Teapot one"],
	);

	const session = sessionOf(sessions[0]!.workspace);
	const view = await viewOf(session, (entries) => entries.length >= 9);
	assert.deepEqual(
		view.entries.map(({ kind }) => kind).filter((kind) => kind !== "pi.system"),
		[
			"pi.harness.input",
			"pi.assistant",
			"pi.tool-result",
			"pi.tool-result",
			"ankit.t3-thread-import.notice",
			"pi.harness.input",
			"pi.assistant",
			"pi.tool-result",
			"pi.assistant",
		],
	);
	assert.equal(model.requests.length, 0);

	// Again: nothing new.
	const again = await run();
	assert.deepEqual([again.known, again.counts.user], [2, 0]);
	assert.equal((await rowsIn(kitchen!.workspace)).length, 1);

	// Going on: the model gets the history with its calls paired, and neither the notice nor another model's thinking.
	model.answers.push({ text: "Buy a longer spout.", tokens: 900 });
	await send(session, "What now?");
	await viewOf(session, (entries) => JSON.stringify(entries).includes("Buy a longer spout."));
	const { body } = model.requests[0]!;
	assert.equal(model.requests.length, 1);
	for (const part of ["Why does the teapot drip?", "measure spout", "4 mm", "lid fits", "too short", "What now?"])
		assert.ok(body.includes(part), part);
	for (const part of ["secret notice", "The spout first."]) assert.ok(!body.includes(part), part);
	const messages = JSON.parse(body).messages as { tool_calls?: { id: string }[]; tool_call_id?: string }[];
	assert.deepEqual(
		messages.flatMap(({ tool_call_id: id }) => (id === undefined ? [] : [id])).sort(),
		messages.flatMap(({ tool_calls: calls }) => (calls ?? []).map(({ id }) => id)).sort(),
	);
	assert.deepEqual(t.errors, []);
});

it("keeps a long thread whole and sends the model its end", async () => {
	await write([thread("long", { messages: longTalk(40, 5_000) })]);
	assert.deepEqual((await run()).failures, []);
	const [row] = (await rowsIn(await piOf())).filter(({ name }) => name === "Teapot long");
	const session = sessionOf(row!.workspace);
	model.answers.push({ text: "Still tea.", tokens: 90_000 });
	await send(session, "And now?");
	await viewOf(session, (entries) => JSON.stringify(entries).includes("Still tea."));
	const { body } = model.requests[0]!;
	assert.equal(model.requests.length, 1);
	assert.ok(body.includes("imported from T3 Code") && body.includes("question 39.") && !body.includes("question 3."));
	assert.deepEqual(t.errors, []);
});

it("goes on with an import a restart cut off, and with a thread that failed", async () => {
	const threads = Array.from({ length: 6 }, (_, at) => thread(`${at}`, { messages: longTalk(60, 300) }));
	await write([...threads, { ...thread("bad"), format: "other" } as unknown as ImportThread]);
	await start();
	await asOwner(async (ctx) => {
		const { progress } = await ctx.get(ThreadImport, {});
		await until(progress, ({ done }) => done >= 2, within("two threads", ctx));
	});
	t = await t.restart(context);
	const result = await ended();
	assert.equal(result.failures.length, 1);
	assert.equal(result.threads, 6);
	const names = (await rowsIn(await piOf())).map(({ name }) => name).filter((name) => name.startsWith("Teapot"));
	assert.deepEqual(
		names.sort(),
		threads.map(({ title }) => title),
	);
	await write([...threads, thread("bad")]);
	const second = await run();
	assert.deepEqual([second.known, second.failures.length, second.counts.user], [6, 0, 2]);
	assert.equal(model.requests.length, 0);
});

const write = (threads: readonly ImportThread[]) => writeBundle(folder, threads);
const options = () => ({ folder, archiveSettled: true });
const check = (): Promise<Tally> => asOwner(async (ctx) => (await ctx.get(ThreadImport, {})).check(options(), ctx));
const start = () => asOwner(async (ctx) => (await ctx.get(ThreadImport, {})).start(options(), ctx));

async function run(): Promise<Tally> {
	await start();
	return ended();
}

/** The import's result once no import runs. */
function ended(): Promise<Tally> {
	return asOwner(async (ctx) => {
		const { progress } = await ctx.get(ThreadImport, {});
		const last = await until(
			progress,
			(state) => !state.running && (state.result ?? state.error) !== undefined,
			within("the import", ctx),
		);
		assert.equal(last.error, undefined);
		return last.result as Tally;
	});
}

const piOf = () => asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));

const rowsIn = (workspace: WorkspaceId) =>
	asServer(async (ctx) => (await until((await ctx.get(Workspace, { workspace })).children, () => true, ctx)).rows);

function send(session: SessionId, text: string): Promise<unknown> {
	return asOwner(async (ctx) =>
		withTicks(await mainOf(session, ctx), "send")!.submit(
			{ parts: [text], whenBusy: "steer", requestId: uuidv7() },
			ctx,
		),
	);
}

function viewOf(
	session: SessionId,
	ready: (entries: ConversationView["entries"]) => boolean,
): Promise<ConversationView> {
	return asOwner(async (ctx) => {
		const read = withTicks(await mainOf(session, ctx), "read")!;
		const seen = (view: unknown) => view !== null && ready((view as ConversationView).entries);
		return (await until(read.view, seen, within("the transcript", ctx))) as ConversationView;
	});
}

/** Makes the stand-in model the one new sessions get, so a run the import started would reach it. */
async function pickDefaultModel(): Promise<void> {
	const pi = await piOf();
	const [provider, defaults] = await asServer(async (ctx) => {
		const first = async (kind: string) => {
			const { list } = await ctx.get(ThingsList, { workspace: pi, kind: kind as KindName, from: "here" });
			return (await until(list, ({ rows }) => rows.length > 0, within(kind, ctx))).rows[0]!;
		};
		return [await first(CompatibleKind.name), await first(SessionDefaultsKind.name)] as const;
	});
	const model = {
		provider: provider.thing as unknown as ProviderId,
		model: ids.model("vendor/tea"),
		thinking: "off",
	} as const;
	await asOwner(async (ctx) => {
		const thing = idOf(SessionDefaultsKind, defaults)!;
		await withTicks(await ctx.get(SessionDefaultsKind.contract, { workspace: pi, thing }), "edit")!.setFields(
			{ model },
			ctx,
		);
	});
}

async function agentOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	return ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
}

async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const agent = await agentOf(session, ctx);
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

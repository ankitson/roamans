// A conversation's tools from a real server and its real session worker, for whoever may see the session and nobody else.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, it } from "node:test";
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
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { Mentions, type MentionTypeName } from "@earendil-works/pi-roam/v1/mentions";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner as machineOwner,
	type PagePerson,
	person,
	refused,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { SessionTools, type ToolRow } from "../contract.ts";
import { SKILL_MENTION } from "../skill-mention.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let t: TestServer;
let owner: PagePerson;
let session: SessionId;
let main: ConversationKey;

before(async () => {
	t = await testServer({ plugins: [ROOT] }, context);
	owner = await machineOwner(t, context);
	session = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		const workspace = await things.pi({}, ctx);
		return sessionOf(
			(await makeWorkspace(things, SessionWorkspace, { workspace, name: "Chat", input: {}, by }, ctx)).workspace,
		);
	}, context);
	main = await as(owner, async (ctx) => (await mainOf(ctx)).main);
});
after(() => t?.close(context));

it("lists the tools of a session's agent on a worker just started", async () => {
	const tools = await as(owner, list);
	const kinds = (kind: ToolRow["kind"]) => tools.filter((tool) => tool.kind === kind);
	const named = (name: string) => tools.find((tool) => tool.name === name);
	assert.equal(named("codemode")?.kind, "direct");
	assert.equal(named("pi__subagents__tools")?.kind, "namespace");
	assert.equal(named("pi__subagents__tools__spawn")?.kind, "script");
	assert.ok(kinds("script").length > kinds("namespace").length);
	assert.equal(new Set(tools.map(({ kind, name }) => `${kind}:${name}`)).size, tools.length, "each once");
	for (const { name, about } of tools) assert.ok(about !== "" && !about.includes("\n"), name);
	assert.deepEqual(t.errors, []);
});

it("lists them for a person who may only view the session, and refuses anyone else", async () => {
	const viewer = await person(t, { name: "Vera", in: [session], role: "viewer" }, context);
	assert.deepEqual(await as(viewer, list), await as(owner, list));
	const outsider = await person(t, { name: "Otto" }, context);
	await refused(as(outsider, list));
});

it("refuses a conversation the session doesn't have", async () => {
	await refused(
		as(owner, (ctx) => listOf("999" as ConversationKey, ctx)),
		"invalid",
	);
});

it("names the skill mention as Pi Roam does", async () => {
	const readable = await as(owner, async (ctx) => {
		const { agent } = await mainOf(ctx);
		const { folder } = (await until(
			withTicks(agent, "read")!.location,
			(at) => at !== null,
			within("its folder", ctx),
		))!;
		await mkdir(join(folder, ".agents/skills/tidy-notes"), { recursive: true });
		await writeFile(
			join(folder, ".agents/skills/tidy-notes/SKILL.md"),
			"---\nname: tidy-notes\ndescription: Tidies notes.\n---\nTidy them.\n",
		);
		const mentions = withTicks(await ctx.get(Mentions, { session, conversation: main }), "send")!;
		const named = (type: MentionTypeName) => ({ type, subject: { name: "tidy-notes" } });
		const check = () =>
			mentions.check({ mentions: [named(SKILL_MENTION), named("pi.prompt.other" as MentionTypeName)] }, ctx);
		// Pi Roam finds a new skill by watching its folder: a moment later.
		let answer = await check();
		while (answer[0] !== "readable") {
			await new Promise((resolve) => setTimeout(resolve, 50));
			answer = await check();
		}
		return answer;
	});
	assert.deepEqual(readable, ["readable", "unavailable"]);
});

const list = (ctx: Ctx<PiRoamPrincipal>) => listOf(main, ctx);

async function mainOf(ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return { agent, main };
}

async function listOf(conversation: ConversationKey, ctx: Ctx<PiRoamPrincipal>): Promise<readonly ToolRow[]> {
	return withTicks(await ctx.get(SessionTools, { session, conversation }), "read")!.list({}, ctx);
}

async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	const client = await t.client(who, context);
	try {
		return await client.root(fn, context);
	} finally {
		await client.close?.(context);
	}
}

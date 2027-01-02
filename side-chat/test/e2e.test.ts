// Side chats on a real Pi Roam server with a real session worker and a stand-in model.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type SessionId, until, withTicks } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	owner as machineOwner,
	person,
	refused,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { SideChat } from "../contract.ts";
import { type As, agentOf, answered, as, newSession, send } from "./session.ts";
import { type StandInModel, standInModel } from "./stand-in-model.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let model: StandInModel;
let t: TestServer;
let me: As;
let session: SessionId;

beforeEach(async () => {
	model = await standInModel();
	t = await testServer({ plugins: [ROOT] }, context);
	const owner = await machineOwner(t, context);
	me = as(t, owner);
	({ session } = await newSession(t, model, owner));
});
afterEach(async () => {
	try {
		await t?.close(context);
	} finally {
		await model.close();
	}
});

it("answers beside the main chat from what was said there, and the main agent never hears of it", async () => {
	await mainKnows("the code is 4711", "Noted.");
	model.answer = () => ({ text: "It is 4711." });
	const side = await fork({ prompt: "side question" });
	assert.equal(side.name, "side-1");
	assert.deepEqual(await answered(me, session, "It is 4711.", side.conversation), [
		"user: the code is 4711",
		"assistant: Noted.",
		"user: side question",
		"assistant: It is 4711.",
	]);
	assert.equal(model.requests.length, 2);
	assert.match(model.requests[1]!, /the code is 4711.*side question/s);
	// Pi Roam lists it, so its tab opens.
	assert.deepEqual(await listed(), [{ name: "side-1", conversation: side.conversation, forked: true }]);

	// The side chat is done: the main chat has only its own turns, and so does what its agent reads.
	model.answer = () => ({ text: "Back to work." });
	await send(me, session, "go on");
	assert.deepEqual(await answered(me, session, "Back to work."), [
		"user: the code is 4711",
		"assistant: Noted.",
		"user: go on",
		"assistant: Back to work.",
	]);
	assert.equal(model.requests.length, 3);
	assert.doesNotMatch(model.requests[2]!, /side question|It is 4711/);
	assert.deepEqual(t.errors, []);
});

it("opens without a question, and answers what is written there later", async () => {
	await mainKnows("the code is 4711", "Noted.");
	const side = await fork({ prompt: "  " });
	assert.equal(model.requests.length, 1);
	model.answer = () => ({ text: "Later." });
	await send(me, session, "asked in its tab", side.conversation);
	await answered(me, session, "Later.", side.conversation);
	assert.match(model.requests[1]!, /the code is 4711.*asked in its tab/s);
	assert.deepEqual(t.errors, []);
});

it("forks before the turn under way, which goes on", async () => {
	await mainKnows("the code is 4711", "Noted.");
	const atWork = Promise.withResolvers<void>();
	const gate = Promise.withResolvers<void>();
	model.answer = async (body) => {
		if (body.includes("side question")) return { text: "Aside." };
		// The main agent's turn: a tool call, then an answer that waits.
		if (!body.includes("tool ran")) return { script: 'return "tool" + " ran";' };
		atWork.resolve();
		await gate.promise;
		return { text: "Long task done." };
	};
	await send(me, session, "a long task");
	await atWork.promise;
	const side = await fork({ prompt: "side question" });
	assert.deepEqual(await answered(me, session, "Aside.", side.conversation), [
		"user: the code is 4711",
		"assistant: Noted.",
		"user: side question",
		"assistant: Aside.",
	]);
	gate.resolve();
	assert.equal((await answered(me, session, "Long task done.")).at(-1), "assistant: Long task done.");
	assert.deepEqual(t.errors, []);
});

it("starts fresh in a session where nothing was said yet", async () => {
	model.answer = () => ({ text: "Hello." });
	const side = await fork({ prompt: "side question" });
	assert.deepEqual(await answered(me, session, "Hello.", side.conversation), [
		"user: side question",
		"assistant: Hello.",
	]);
	assert.deepEqual(await listed(), [{ name: "side-1", conversation: side.conversation, forked: false }]);
});

it("forks a side chat too, and gives each its own name", async () => {
	await mainKnows("the code is 4711", "Noted.");
	model.answer = () => ({ text: "Aside." });
	const first = await fork({ prompt: "first aside" });
	await answered(me, session, "Aside.", first.conversation);
	const second = await fork({ from: first.conversation, prompt: "second aside" });
	assert.equal((await answered(me, session, "Aside.", second.conversation)).length, 6);
	assert.match(model.requests.at(-1)!, /first aside.*second aside/s);

	const both = await Promise.all([fork({}), fork({})]);
	assert.deepEqual([first, second, ...both].map(({ name }) => name).sort(), ["side-1", "side-2", "side-3", "side-4"]);
	// A name that is taken is refused, with nothing left behind.
	await refused(fork({ name: "side-1" }), "invalid");
	await refused(fork({ from: "999999" as ConversationKey }), "invalid");
	assert.equal((await listed()).length, 4);
});

it("is for people who may write in the session", async () => {
	const reader = as(t, await person(t, { name: "Rita", in: [session], role: "viewer" }, context));
	assert.equal(await reader(async (ctx) => withTicks(await ctx.get(SideChat, { session }), "send")), undefined);
	const outsider = as(t, await person(t, { name: "Otto" }, context));
	await refused(outsider((ctx) => ctx.get(SideChat, { session })));
	assert.equal(model.requests.length, 0);
	assert.deepEqual(await listed(), []);

	const writer = as(t, await person(t, { name: "Wim", in: [session], role: "participant" }, context));
	model.answer = () => ({ text: "Welcome." });
	const side = await fork({ prompt: "may I" }, writer);
	await answered(writer, session, "Welcome.", side.conversation);
});

/** The main agent heard `text` and answered `answer`. */
async function mainKnows(text: string, answer: string): Promise<void> {
	model.answer = () => ({ text: answer });
	await send(me, session, text);
	await answered(me, session, answer);
}

type Asked = { readonly from?: ConversationKey; readonly prompt?: string; readonly name?: string };

/** Forks a side chat as `who`. */
function fork(asked: Asked, who: As = me) {
	return who(async (ctx) => withTicks(await ctx.get(SideChat, { session }), "send")!.fork(asked, ctx));
}

/** The session's subagents not archived, as the page lists them. */
function listed() {
	return me(async (ctx) => {
		const { agent } = await agentOf(session, ctx);
		const { rows } = await until(agent.subagents, () => true, within("the subagents", ctx));
		return rows.map(({ name, conversation, forked }) => ({ name, conversation, forked }));
	});
}

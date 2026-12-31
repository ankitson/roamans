import assert from "node:assert/strict";
import { it } from "node:test";
import type { PersonId } from "@earendil-works/pi-roam/v1";
import { completed, contextStart, entriesOf } from "../entries.ts";
import { paired } from "../read-native.ts";
import { answersOf } from "../read-t3.ts";
import { batches } from "../server.ts";
import { longTalk, TEAPOT } from "./bundle.ts";

const PERSON = { person: "person_1" as PersonId, name: "Ann" };

it("gives a cut-off call a failed result right after its answer", () => {
	const messages = completed(TEAPOT);
	const at = messages.findIndex(({ id }) => id === "a2");
	const result = messages[at + 1]!;
	assert.ok(result.role === "result" && result.call === "cut" && result.failed === true);
	assert.equal(messages.length, TEAPOT.length + 1);
});

it("starts a long thread's context at a person's message, and leaves a short one whole", () => {
	assert.equal(contextStart(TEAPOT), undefined);
	const talk = longTalk(10, 1_000);
	const start = contextStart(talk, 3_500)!;
	assert.equal(talk[start]!.role, "user");
	assert.equal(talk[start]!.id, "u7");
	const last = entriesOf(talk, "T3 Code", PERSON, 3_500).at(-1)!;
	assert.deepEqual(last.head, { request: "ankit.t3-thread-import:u7" });
});

it("never starts the context at a result", () => {
	const [user, answer, ...rest] = completed(TEAPOT);
	const big = rest.map((message) => (message.id === "r2" ? { ...message, text: "x".repeat(40_000) } : message));
	const messages = [user!, answer!, ...(big as typeof rest)];
	assert.notEqual(messages[contextStart(messages, 5_000)!]!.role, "result");
});

it("keeps calls whose ids repeat, each with its own result", () => {
	const by = { provider: "vendor", model: "teapot-1" };
	const run = (turn: number) => [
		{
			role: "assistant" as const,
			id: `a${turn}`,
			at: turn * 100,
			...by,
			parts: [{ type: "call" as const, id: "read:0", name: "read", args: { path: `${turn}` } }],
		},
		{ role: "result" as const, id: `r${turn}`, at: turn * 100 + 50, call: "read:0", text: `of ${turn}` },
	];
	const messages = paired([...run(1), ...run(2)]);
	assert.deepEqual(
		messages.flatMap((message) => (message.role === "result" ? [[message.call, message.text]] : [])),
		[
			["read:0", "of 1"],
			["read:0#2", "of 2"],
		],
	);
});

it("puts calls that ran beside each other in one answer, later ones in the next", () => {
	const step = (id: string, at: number, end: number) => ({
		kind: "part" as const,
		at,
		end,
		id,
		provider: "vendor",
		model: "teapot-1",
		part: { type: "call" as const, id, name: "read", args: {} },
	});
	const answers = answersOf([step("one", 0, 10), step("two", 5, 12), step("three", 12, 20)]);
	assert.deepEqual(
		answers.map((message) => (message.role === "assistant" ? message.parts.length : 0)),
		[2, 1],
	);
});

it("hands a worker its entries in bounded batches, in order", () => {
	const entries = entriesOf(longTalk(150, 10_000), "T3 Code", PERSON);
	const sent = [...batches(entries)];
	assert.ok(sent.length > 1);
	assert.deepEqual(sent.flat(), entries);
});

// The reminder's place and words, the context's size that brings it, and the requests pi-ai makes of it.
import assert from "node:assert/strict";
import { it } from "node:test";
import {
	type Api,
	type AssistantMessage,
	anthropicMessagesApi,
	googleGenerativeAIApi,
	type Message,
	type Model,
	openAICompletionsApi,
	type ToolResultMessage,
} from "@earendil-works/pi-roam/v1/worker";
import { estimateMessages } from "../context-size.ts";
import { handoffReminder, withReminder } from "../handoff-reminder.ts";

const user = (content: string, timestamp: number): Message => ({ role: "user", content, timestamp });
const answer = (timestamp: number, totalTokens: number, calls: readonly string[] = []): AssistantMessage => ({
	role: "assistant",
	content: [
		{ type: "text", text: "Working." },
		...calls.map((id) => ({ type: "toolCall" as const, id, name: "read", arguments: { path: id } })),
	],
	api: "anthropic-messages",
	provider: "p",
	model: "m",
	usage: {
		input: totalTokens,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	},
	stopReason: calls.length > 0 ? "toolUse" : "stop",
	timestamp,
});
const result = (toolCallId: string, timestamp: number): ToolResultMessage => ({
	role: "toolResult",
	toolCallId,
	toolName: "read",
	content: [{ type: "text", text: `content of ${toolCallId}` }],
	isError: false,
	timestamp,
});
const marker = user("\u0001provider.conversation:7", 0);

const afterUser: readonly Message[] = [user("first", 1), answer(2, 210_000), user("second", 3)];
const afterTools: readonly Message[] = [
	user("first", 1),
	answer(2, 210_000, ["a", "b"]),
	result("a", 3),
	result("b", 4),
];

it("puts the reminder last and leaves everything before it alone", () => {
	for (const messages of [afterUser, afterTools]) {
		const sent = withReminder(messages, "REMINDER", 9);
		assert.deepEqual(sent, [...messages, { role: "user", content: "REMINDER", timestamp: 9 }]);
		for (const [at, message] of messages.entries()) assert.equal(sent[at], message);
	}
});

it("keeps another plugin's marker at the very end", () => {
	assert.deepEqual(withReminder([...afterTools, marker], "REMINDER", 9), [...afterTools, user("REMINDER", 9), marker]);
	// What a person wrote is no marker, whatever it starts with, nor is one that isn't last.
	const written = user("\u0001typed", 5);
	assert.equal(withReminder([...afterUser, written], "REMINDER", 9).at(-1)!.timestamp, 9);
	assert.equal(withReminder([marker, ...afterUser], "REMINDER", 9).at(-1)!.timestamp, 9);
});

it("says the sizes, that the user asked for it, what to do, and the user's instructions", () => {
	const text = handoffReminder(212_345, 200_000, "  List the branches.\n");
	assert.match(text, /^<sender kind="plugin" plugin="ankit\.early-compaction" name="Early compaction"\/>\n/);
	assert.match(text, /about 212K tokens, past its handoff threshold of 200K/);
	assert.match(text, /The user has enabled automatic handoff for this conversation\./);
	assert.match(text, /overrides the `handoff` tool's rule against calling it on your own/);
	assert.match(text, /Finish the current step cleanly/);
	assert.match(text, /call the `handoff` tool directly, .*self-contained continuation note.*fresh context/);
	assert.match(text, /<handoff_instructions>\nList the branches\.\n<\/handoff_instructions>$/);
	assert.doesNotMatch(handoffReminder(212_345, 200_000, "  "), /instructions for the note/);
});

it("measures a context by its newest answer, but not by one a compaction kept", () => {
	assert.equal(estimateMessages(afterUser), 210_000 + Math.ceil("second".length / 3.5));
	assert.equal(estimateMessages([user("x".repeat(350), 1)]), 100);
	const failed: AssistantMessage = { ...answer(4, 900_000), stopReason: "error" };
	assert.equal(estimateMessages([...afterUser, failed]), estimateMessages(afterUser));
	// The summary stands before the answers it kept, and is newer.
	const compacted = [user("summary", 10), answer(2, 210_000), user("second", 3)];
	assert.ok(estimateMessages(compacted) < 100);
	assert.equal(estimateMessages([...compacted, answer(11, 30_000)]), 30_000);
});

/** What pi-ai sends for `messages`, read before it goes out. */
async function payloadOf(api: Api, messages: readonly Message[]): Promise<unknown> {
	const apis = {
		"anthropic-messages": anthropicMessagesApi,
		"google-generative-ai": googleGenerativeAIApi,
		"openai-completions": openAICompletionsApi,
	} as const;
	const model = {
		id: "m",
		name: "m",
		api,
		provider: "p",
		baseUrl: "http://127.0.0.1:9",
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 1_000_000,
		maxTokens: 1_000,
	} as Model<never>;
	let sent: unknown;
	const stream = apis[api as keyof typeof apis]().streamSimple(
		model,
		{ messages: [...messages] } as never,
		{
			apiKey: "none",
			onPayload: (payload: unknown) => {
				sent = structuredClone(payload);
				throw new Error("not sent");
			},
		} as never,
	);
	await stream.result();
	assert.ok(sent !== undefined, `${api} made a request`);
	return sent;
}

it("makes requests each provider takes, after a person's message and after tools' results", async () => {
	const sent = (api: Api, messages: readonly Message[]) => payloadOf(api, withReminder(messages, "REMINDER", 9));
	type Turns = { messages: { role: string; content: unknown }[] };

	const claude = ((await sent("anthropic-messages", afterTools)) as Turns).messages;
	assert.deepEqual(
		claude.map(({ role }) => role),
		["user", "assistant", "user", "user"],
	);
	// Both results in the one turn right after their calls, the reminder in the next.
	const results = claude[2]!.content as { type: string }[];
	assert.deepEqual(
		results.map(({ type }) => type),
		["tool_result", "tool_result"],
	);
	assert.match(JSON.stringify(claude[3]), /REMINDER/);
	assert.deepEqual(
		((await sent("anthropic-messages", afterUser)) as Turns).messages.map(({ role }) => role),
		["user", "assistant", "user", "user"],
	);

	const openai = ((await sent("openai-completions", afterTools)) as Turns).messages;
	assert.deepEqual(
		openai.map(({ role }) => role),
		["user", "assistant", "tool", "tool", "user"],
	);

	const gemini = (await sent("google-generative-ai", afterTools)) as { contents: { role: string; parts: object[] }[] };
	assert.deepEqual(
		gemini.contents.map(({ role, parts }) => [role, ...parts.map((part) => Object.keys(part)[0])]),
		[
			["user", "text"],
			["model", "text", "functionCall", "functionCall"],
			["user", "functionResponse", "functionResponse"],
			["user", "text"],
		],
	);
});

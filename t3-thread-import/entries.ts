// A thread as the entries of a Pi Roam session: the same kinds with the same shapes the harness itself writes, so the
// transcript, search, compaction and later requests take them as any others.

import type { PersonId } from "@earendil-works/pi-roam/v1";
import { inputDraft } from "@earendil-works/pi-roam/v1/harness";
import type { AssistantMessage, ImportImage, ImportMessage, ResultMessage } from "./format.ts";

/** One entry to append. `request` makes it once only; `head` starts the model's context at an entry, or at itself. */
export type HistoryEntry = {
	readonly request: string;
	readonly kind: string;
	readonly data?: unknown;
	readonly model?: readonly unknown[];
	readonly head?: "self" | { readonly request: string };
};

/** At most about this much of a thread stays in the model's context. */
export const CONTEXT_TOKENS = 100_000;

/** The kinds of Durable's entries (`pi-durable`'s `entries.ts`), here for the server, which doesn't load Durable. */
const ASSISTANT = "pi.assistant";
const RESULT = "pi.tool-result";
const COMPACTION = "pi.compaction";
export const NOTICE = "ankit.t3-thread-import.notice";

const PLUGIN = "ankit.t3-thread-import";
const NO_USAGE = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

const imageParts = (images: readonly ImportImage[] = []) =>
	images.map(({ data, mimeType }) => ({ type: "image" as const, data, mimeType }));

/** What a request with the message costs, roughly: thinking of another model is never sent. */
function tokensOf(message: ImportMessage): number {
	const images = "images" in message ? (message.images?.length ?? 0) * 1_200 : 0;
	if (message.role === "notice") return 0;
	if (message.role !== "assistant") return Math.ceil(message.text.length / 4) + images;
	return message.parts.reduce((sum, part) => {
		if (part.type === "thinking") return sum;
		return sum + Math.ceil((part.type === "text" ? part.text.length : JSON.stringify(part.args).length + 40) / 4);
	}, 0);
}

/** Every call with a result right after its answer: a call without one would be shown as running for good. */
export function completed(messages: readonly ImportMessage[]): ImportMessage[] {
	const answered = new Set(messages.flatMap((message) => (message.role === "result" ? [message.call] : [])));
	return messages.flatMap((message): ImportMessage[] => {
		if (message.role !== "assistant") return [message];
		const open = message.parts.flatMap((part): ResultMessage[] =>
			part.type === "call" && !answered.has(part.id)
				? [
						{
							role: "result",
							id: `${message.id}:no-result:${part.id}`,
							at: message.at,
							call: part.id,
							text: "No result: the call was cut off, or its result was not kept.",
							failed: true,
						},
					]
				: [],
		);
		return open.length === 0 ? [message] : [message, ...open];
	});
}

/**
 * Where the model's context starts when all of `messages` would be too much: the first message of a person or an
 * agent after which at most `limit` tokens follow, else the first answer (never a result, whose call would be cut
 * off); `undefined` when all of it fits. A summary of the source's own already starts the context anew.
 */
export function contextStart(messages: readonly ImportMessage[], limit = CONTEXT_TOKENS): number | undefined {
	let tokens = 0;
	let answer: number | undefined;
	let said: number | undefined;
	for (let index = messages.length - 1; index >= 0; index--) {
		const message = messages[index]!;
		tokens += tokensOf(message);
		if (tokens > limit) return said ?? answer ?? messages.length - 1;
		if (message.role === "summary") return undefined;
		if (message.role === "user") said = index;
		else if (message.role === "assistant") answer = index;
	}
	return undefined;
}

export function entriesOf(
	all: readonly ImportMessage[],
	app: string,
	by: { readonly person: PersonId; readonly name: string },
	limit = CONTEXT_TOKENS,
): HistoryEntry[] {
	const messages = completed(all);
	const requestOf = (id: string) => `${PLUGIN}:${id}`;
	const names = new Map(
		messages.flatMap((message) =>
			message.role === "assistant"
				? message.parts.flatMap((part) => (part.type === "call" ? [[part.id, part.name] as const] : []))
				: [],
		),
	);
	const entries = messages.map((message): HistoryEntry => {
		const request = requestOf(message.id);
		const timestamp = message.at;
		switch (message.role) {
			case "user": {
				const author =
					message.from === undefined
						? ({ kind: "person", ...by } as const)
						: ({ kind: "plugin", plugin: PLUGIN as never, name: message.from } as const);
				const { content, entry } = inputDraft(author, message.text, []);
				const model = [{ role: "user", content: [...content, ...imageParts(message.images)], timestamp }];
				return { request, kind: entry.kind, data: entry.data, model };
			}
			case "assistant":
				return { request, kind: ASSISTANT, model: [answerOf(message)] };
			case "result": {
				const diagnostics =
					message.exitCode === undefined
						? []
						: [{ severity: "error", code: "exit_code", message: `Command exited with code ${message.exitCode}` }];
				const result = {
					role: "toolResult",
					toolCallId: message.call,
					toolName: names.get(message.call) ?? "tool",
					content: [{ type: "text", text: message.text }, ...imageParts(message.images)],
					...(message.diff === undefined ? {} : { details: { diff: message.diff } }),
					isError: message.failed ?? false,
					timestamp,
				};
				return { request, kind: RESULT, model: [result], data: { diagnostics } };
			}
			case "summary": {
				const text = `Summary of the conversation so far, made when it was compacted in ${app}:\n\n${message.text}`;
				return compaction(request, "self", text, timestamp);
			}
			default:
				return { request, kind: NOTICE, data: { title: message.title, text: message.text, at: message.at } };
		}
	});
	const start = contextStart(messages, limit);
	const last = messages.at(-1);
	if (start !== undefined && start > 0 && last !== undefined) {
		const text =
			`This conversation was imported from ${app}. Its earlier messages are too long for your context and nobody ` +
			"summarized them: they are in this session's history, where your context tools can search and read them.";
		entries.push(compaction(requestOf("context"), { request: requestOf(messages[start]!.id) }, text, last.at));
	}
	return entries;
}

const compaction = (request: string, head: NonNullable<HistoryEntry["head"]>, text: string, timestamp: number) => ({
	request,
	kind: COMPACTION,
	head,
	model: [{ role: "user", content: [{ type: "text", text }], timestamp }],
	data: { reason: "manual" },
});

/** Its thinking has no signature: Pi shows it, and leaves it out of requests to any other model. */
function answerOf({ provider, model, parts, at }: AssistantMessage) {
	return {
		role: "assistant",
		content: parts.map((part) => {
			if (part.type === "text") return { type: "text", text: part.text };
			if (part.type === "thinking") return { type: "thinking", thinking: part.text };
			return { type: "toolCall", id: part.id, name: part.name, arguments: part.args };
		}),
		api: "imported",
		provider,
		model,
		usage: NO_USAGE,
		stopReason: parts.some(({ type }) => type === "call") ? "toolUse" : "stop",
		timestamp: at,
	};
}

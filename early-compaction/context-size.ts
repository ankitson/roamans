// How many tokens a context has, for the worker's hooks: pi-ai's estimate (`utils/estimate.ts`), which Durable uses and
// Pi Roam's API doesn't export.

import type { AssistantMessage, Message, Usage } from "@earendil-works/pi-roam/v1/worker";

/** pi-ai's estimate of what no answer has measured yet. */
export const CHARS_PER_TOKEN = 3.5;
export const IMAGE_CHARS = 4_800;
/** Answers Durable leaves out of the context. */
export const EXCLUDED_STOPS: ReadonlySet<string> = new Set(["aborted", "error", "deferred"]);

/** The size of the request an answer came to, with the answer. */
export function measuredTokens({ totalTokens, input, output, cacheRead, cacheWrite }: Usage): number {
	return totalTokens || input + output + cacheRead + cacheWrite;
}

/**
 * The tokens of a context of `messages`: the newest answer's usage and an estimate of what came after it. An answer
 * older than a message before it was kept by a compaction: it measured the context that one replaced.
 */
export function estimateMessages(messages: readonly Message[]): number {
	let measured: AssistantMessage | undefined;
	let from = 0;
	let newest = Number.NEGATIVE_INFINITY;
	for (const [index, message] of messages.entries()) {
		if (
			message.role === "assistant" &&
			message.timestamp >= newest &&
			!EXCLUDED_STOPS.has(message.stopReason) &&
			measuredTokens(message.usage) > 0
		) {
			measured = message;
			from = index + 1;
		}
		newest = Math.max(newest, message.timestamp);
	}
	return messages
		.slice(from)
		.reduce((sum, message) => sum + messageTokens(message), measured ? measuredTokens(measured.usage) : 0);
}

function messageTokens(message: Message): number {
	if (message.role === "assistant" && EXCLUDED_STOPS.has(message.stopReason)) return 0;
	return Math.ceil(messageChars(message) / CHARS_PER_TOKEN);
}

function messageChars(message: Message): number {
	if (message.role === "system") {
		const { role: _, timestamp: _at, ...prompt } = message;
		return JSON.stringify(prompt).length;
	}
	if (typeof message.content === "string") return message.content.length;
	let chars = 0;
	for (const block of message.content) {
		if (block.type === "text") chars += block.text.length;
		else if (block.type === "thinking") chars += block.thinking.length;
		else if (block.type === "toolCall") chars += block.name.length + JSON.stringify(block.arguments ?? {}).length;
		else chars += IMAGE_CHARS;
	}
	return chars;
}

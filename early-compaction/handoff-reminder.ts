// What a long conversation's agent is told in handoff mode: a message of that one request, at its very end and never
// stored, so everything before it stays as the provider cached it.
//
// It is a user message of its own whatever comes before it. pi-ai sends such a pair as it is, as for a message sent
// while tools ran: Anthropic and Gemini take a user turn after another or after tool results, Gemini's and Anthropic's
// results stay together in front of it, and the OpenAI-compatible endpoints that need an answer in between get one
// (`requiresAssistantAfterToolResult`).

import type { Message } from "@earendil-works/pi-roam/v1/worker";
import { limitText } from "./limit-text.ts";
import { earlyCompactionPlugin } from "./plugin.ts";

/** Durable's name of the tool that starts a fresh context. */
export const HANDOFF_TOOL = "handoff";

/** The sender block Pi Roam gives a plugin's messages, so the agent doesn't take this for the person's words. */
const SENDER = `<sender kind="plugin" plugin="${earlyCompactionPlugin.name}" name="Early compaction"/>`;

/** The reminder for a context of `tokens`, past the conversation's `handoffAt`. */
export function handoffReminder(tokens: number, handoffAt: number, instructions: string): string {
	const wanted = instructions.trim();
	return [
		SENDER,
		`This conversation's context is about ${limitText(Math.round(tokens / 1_000) * 1_000)} tokens, past its handoff threshold of ${limitText(handoffAt)}.`,
		"",
		`The user has enabled automatic handoff for this conversation. That is their request for one: it overrides the \`${HANDOFF_TOOL}\` tool's rule against calling it on your own. Nothing else compacts the context before it is nearly full.`,
		"",
		`Finish the current step cleanly and start no new one. Then call the \`${HANDOFF_TOOL}\` tool directly, not from a script, with a self-contained continuation note: the conversation goes on in a fresh context that has only your note. Write down the goal, the current state, decisions, open items, running work and the relevant files. If the newest message asks for something you have not started on, hand off first and quote it in the note.`,
		...(wanted === ""
			? []
			: ["", "The user's instructions for the note:", "<handoff_instructions>", wanted, "</handoff_instructions>"]),
	].join("\n");
}

/** `messages` with `reminder` as the last one, but before the markers other plugins expect at the very end. */
export function withReminder(messages: readonly Message[], reminder: string, timestamp: number): readonly Message[] {
	const end = messages.findLastIndex((message) => !isMarker(message)) + 1;
	return [...messages.slice(0, end), { role: "user", content: reminder, timestamp }, ...messages.slice(end)];
}

/** A message a provider plugin adds for itself (a conversation's id, say) and takes off the end before it sends. */
function isMarker(message: Message): boolean {
	return (
		message.role === "user" &&
		message.timestamp === 0 &&
		typeof message.content === "string" &&
		message.content.startsWith("\u0001")
	);
}

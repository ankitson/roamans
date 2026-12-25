// What the agent reads: a watch's wake-ups and the last line of `t3_watch`'s answer.

import type { PendingRequest, RunOutcome } from "./t3-thread.ts";

/** The thread a text is about: its id, its page and what the agent called it. */
export type Named = { readonly threadId: string; readonly url: string; readonly label?: string | undefined };

const OUTCOME_WORDS: Readonly<Record<RunOutcome, string>> = {
	completed: "completed",
	failed: "failed",
	interrupted: "was interrupted",
	cancelled: "was cancelled",
	rolled_back: "was rolled back",
};

/** The wake-up for a thread that finished. */
export function settledText(thread: Named, outcome: RunOutcome): string {
	return lines(
		`The T3 Code thread ${nameOf(thread)} ${OUTCOME_WORDS[outcome]}. ${readIt(thread)}`,
		"This watch is over. After sending the thread more work with mcp__t3__t3_thread_send, call t3_watch again.",
		where(thread),
	);
}

/** The wake-up for a thread that waits for an answer. */
export function needsInputText(thread: Named, request: PendingRequest): string {
	return lines(
		`The T3 Code thread ${nameOf(thread)} needs input. ${answerIt(thread, request)}`,
		"It is still watched: end your turn afterwards, and you are woken when it finishes or asks again.",
		where(thread),
	);
}

/** The wake-up for a thread T3 no longer has. */
export function goneText(thread: Named): string {
	return lines(`The T3 Code thread ${nameOf(thread)} no longer exists, so its watch ended.`, where(thread));
}

/** The wake-up when T3 keeps refusing the token: the agent would wait for news that can't come. */
export function blindText(thread: Named, why: string): string {
	return lines(
		`The T3 Code thread ${nameOf(thread)} can't be watched now: ${why}.`,
		"Tell the user that the t3-watch token must be renewed (the plugin's README says how). The watch goes on by itself " +
			"once it is. Until then, look at the thread with mcp__t3__t3_thread_read.",
		where(thread),
	);
}

/** What to do after `t3_watch` registered a watch. */
export const WATCHING_NEXT =
	"End your turn now unless you have other work: you are woken when the thread finishes or needs input. Don't poll it.";

/** What to do with a thread that had finished when `t3_watch` looked. */
export const settledNext = (thread: Named) => `It has finished already, so no wake-up will come. ${readIt(thread)}`;

/** What to do with a thread that already waits for an answer when `t3_watch` looks. */
export const needsInputNext = (thread: Named, request: PendingRequest) =>
	`${answerIt(thread, request)} It is watched: you are woken when it finishes or asks again.`;

const readIt = ({ threadId }: Named) =>
	`Read its answer with mcp__t3__t3_thread_read({ threadId: ${JSON.stringify(threadId)} }).`;

/** Who may answer `request`, and how. */
function answerIt({ threadId }: Named, { kind }: PendingRequest): string {
	switch (kind) {
		case "question":
			return (
				`It asks a question: read it with mcp__t3__t3_pending_request({ action: "list", threadId: ` +
				`${JSON.stringify(threadId)} }), then action "read". Answer with action "respond" only when the user's ` +
				"instructions settle it; else ask the user and give them the link."
			);
		case "approval":
			return "It waits for an approval, which only the user can give: tell them, with the link.";
		case "card":
			return "It waits for a secret, a link or a sign-in, which only the user can give: tell them, with the link.";
	}
}

/** The thread as a sentence names it: its label on one line, else its id. */
const nameOf = ({ label, threadId }: Named) => JSON.stringify(label?.replace(/\s+/g, " ").trim() || threadId);

const where = ({ threadId, url }: Named) => `Thread: ${threadId}\nLink: ${url}`;

const lines = (...parts: readonly string[]) => parts.join("\n");

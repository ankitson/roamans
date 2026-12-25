// Decides what a watch does with what its thread was seen doing: nothing, tell the agent that the thread waits for an
// answer (once per request), or that it finished (which ends the watch).

import type { WatchStatus } from "./own.ts";
import type { PendingRequest, RunOutcome, ThreadSeen } from "./t3-thread.ts";

/** What a watch remembers of its thread between two looks. */
export type WatchProgress = {
	readonly status: WatchStatus;
	/** The requests the agent was told of that still wait. */
	readonly told: readonly string[];
	/** When the thread was first seen finished with this run, while that is being confirmed. */
	readonly finishing: { readonly run: string; readonly since: number } | null;
};

/** What a watch knows before its first look. */
export const NOTHING_SEEN: WatchProgress = { status: "unknown", told: [], finishing: null };

/** What to tell the agent, if anything, and what the watch remembers after it. */
export type Decision =
	| { readonly kind: "wait"; readonly progress: WatchProgress }
	| { readonly kind: "needs_input"; readonly request: PendingRequest; readonly progress: WatchProgress }
	| { readonly kind: "settled"; readonly run: string; readonly outcome: RunOutcome };

/**
 * How long a finish is confirmed where another run may follow by itself: T3 records the run that background work wakes,
 * or the one continuing a run its restart cut, a moment after the thread looks finished (T3's own wait allows 10 s).
 */
export const CONFIRM_MS = 10_000;

/** What a watch at `progress` does with `thread`, seen at `now`. */
export function decide(progress: WatchProgress, thread: ThreadSeen, now: number): Decision {
	const told = progress.told.filter((id) => thread.requests.some((request) => request.id === id));
	if (thread.state === "settled") {
		const mayGoOn =
			thread.outcome === "interrupted" || progress.status === "background" || progress.finishing?.run === thread.run;
		const since = progress.finishing?.run === thread.run ? progress.finishing.since : now;
		if (!mayGoOn || now - since >= CONFIRM_MS) return { kind: "settled", run: thread.run, outcome: thread.outcome };
		return { kind: "wait", progress: { status: "finishing", told, finishing: { run: thread.run, since } } };
	}
	const waiting = thread.requests.length > 0;
	const next = { status: waiting ? "needs_input" : thread.state, told, finishing: null } as const;
	const request = thread.requests.find(({ id }) => !told.includes(id));
	if (request === undefined) return { kind: "wait", progress: next };
	// The others waiting now are in the same news: the agent looks at all of them.
	const all = thread.requests.map(({ id }) => id);
	return { kind: "needs_input", request, progress: { ...next, told: all } };
}

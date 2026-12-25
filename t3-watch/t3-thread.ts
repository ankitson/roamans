// Reads what a T3 Code thread is doing out of T3's thread snapshot (`GET /api/orchestration/threads/:id/bounded`, T3
// 0.1.16's `OrchestrationV2ThreadProjection`). Only ids, statuses and times are read: never a title, a message or an
// answer. The rules follow T3's own (`threadShellFromProjection`, `latestUnheldRun`, `derivePendingBackgroundWork`).

/** How a T3 run ended (T3's terminal run statuses; it has no "error": a provider's error is `failed`). */
export type RunOutcome = "completed" | "failed" | "interrupted" | "cancelled" | "rolled_back";

/** What waits for an answer in a thread, and who may give it. */
export type PendingRequest = {
	readonly id: string;
	/** `question`: an agent may answer it too. `approval` and `card` (a secret, a link, a sign-in): only a person. */
	readonly kind: "question" | "approval" | "card";
};

/** What a thread does now, newest request first. */
export type ThreadSeen = { readonly requests: readonly PendingRequest[] } & (
	| { readonly state: "idle" | "working" }
	/** The run ended and work it started goes on (`background`), or everything did (`settled`). */
	| { readonly state: "background" | "settled"; readonly run: string; readonly outcome: RunOutcome }
);

type Fields = Readonly<Record<string, unknown>>;

const OUTCOMES: ReadonlySet<string> = new Set<RunOutcome>([
	"completed",
	"failed",
	"interrupted",
	"cancelled",
	"rolled_back",
]);

/** The statuses of a subagent that still works. */
const ACTIVE_WORK: ReadonlySet<unknown> = new Set(["pending", "running", "waiting"]);

/** How long a finished run's background work is waited for: work T3 lost track of must not hold a wake-up forever. */
export const BACKGROUND_MAX_MS = 30 * 60_000;

/** What the thread of T3's `snapshot` does at `now`; `undefined` when the answer has another shape than this reads. */
export function readThread(snapshot: unknown, now: number): ThreadSeen | undefined {
	const projection = fieldsOf(fieldsOf(snapshot)?.projection);
	const runs = rowsOf(projection?.runs);
	if (projection === undefined || runs === undefined || !runs.every((run) => typeof run.id === "string"))
		return undefined;
	const active = runs.filter((run) => !isOver(run) && !isHeld(run));
	const requests = pendingRequests(projection, new Set(active.map(({ id }) => id)));
	if (active.length > 0) return { state: "working", requests };
	const last = latestRun(runs);
	if (last === undefined) return { state: "idle", requests };
	const run = { run: last.id as string, outcome: last.status as RunOutcome, requests };
	// Only a completed run's work reports back to it: a failed or stopped one is news now.
	const waits = run.outcome === "completed" && now - timeOf(last.completedAt) < BACKGROUND_MAX_MS;
	return { state: waits && hasBackgroundWork(projection, runs) ? "background" : "settled", ...run };
}

/** Whether `run` ended. */
const isOver = (run: Fields) => OUTCOMES.has(run.status as string);

/** Whether `run` is a message kept in the queue until a person sends it on. */
const isHeld = (run: Fields) => run.status === "queued" && run.queueHeld === true;

/** The newest ended run of `runs`; not one cancelled before it started, whose message an earlier run took over. */
function latestRun(runs: readonly Fields[]): Fields | undefined {
	const ended = runs.filter(isOver).toSorted((left, right) => Number(right.ordinal) - Number(left.ordinal));
	return ended.find((run) => !(run.status === "cancelled" && run.startedAt == null)) ?? ended[0];
}

/** Whether work a run of `runs` started goes on: a subagent, or a task T3 holds the run's completion for. */
function hasBackgroundWork(projection: Fields, runs: readonly Fields[]): boolean {
	const undone = new Set(runs.filter(({ status }) => status === "rolled_back").map(({ id }) => id));
	const subagents = rowsOf(projection.subagents) ?? [];
	if (subagents.some(({ status, runId }) => ACTIVE_WORK.has(status) && !undone.has(runId))) return true;
	// A command or a monitor is as often a dev server as a wait: it counts only when the agent awaits it.
	return backgroundTasks(projection).some(
		({ kind, awaited }) => awaited === true || (kind !== "command" && kind !== "monitor"),
	);
}

/** The background tasks the thread's provider conversation reports. */
function backgroundTasks(projection: Fields): readonly Fields[] {
	const current = fieldsOf(projection.thread)?.activeProviderThreadId;
	return (rowsOf(projection.providerThreads) ?? [])
		.filter(({ id }) => current == null || id === current)
		.flatMap(({ pendingBackgroundTasks }) => rowsOf(pendingBackgroundTasks) ?? []);
}

/** What waits for an answer in the thread, newest first; a card only while its run (one of `active`) waits for it. */
function pendingRequests(projection: Fields, active: ReadonlySet<unknown>): readonly PendingRequest[] {
	const asked = (rowsOf(projection.runtimeRequests) ?? [])
		.filter(({ status }) => status === "pending")
		.map((request) => ({
			id: String(request.id),
			kind: request.kind === "user_input" ? ("question" as const) : ("approval" as const),
			at: timeOf(request.createdAt),
		}));
	const cards = (rowsOf(projection.turnItems) ?? [])
		.filter(
			({ type, status, runId }) =>
				(type === "secret_request" || type === "link_request") && status === "waiting" && active.has(runId),
		)
		.map((card) => ({ id: String(card.id), kind: "card" as const, at: timeOf(card.startedAt ?? card.updatedAt) }));
	const signIns = backgroundTasks(projection)
		.filter(({ needsUserAction }) => needsUserAction === true)
		.map(({ taskId }) => ({ id: String(taskId), kind: "card" as const, at: 0 }));
	return [...asked, ...cards, ...signIns]
		.toSorted((left, right) => right.at - left.at)
		.map(({ id, kind }) => ({ id, kind }));
}

/** T3's time `value` (an ISO text) in milliseconds; 0 when it is none. */
const timeOf = (value: unknown) => (typeof value === "string" ? Date.parse(value) || 0 : 0);

const fieldsOf = (value: unknown): Fields | undefined =>
	typeof value === "object" && value !== null ? (value as Fields) : undefined;

const rowsOf = (value: unknown): readonly Fields[] | undefined =>
	Array.isArray(value) ? value.filter((row) => fieldsOf(row) !== undefined) : undefined;

// T3 thread snapshots for the tests: T3 0.1.16's bounded thread answer, cut to what the plugin reads, beside texts it
// must never pass on.

/** When the tests' runs end. */
export const ENDED = Date.parse("2026-12-25T10:00:00.000Z");

/** A text only T3 may show: it stands where titles, prompts and answers do. */
export const PRIVATE = "private words";

type Row = Readonly<Record<string, unknown>>;

/** A run of ordinal `ordinal` with status `status`. */
export function run(ordinal: number, status: string, more: Row = {}): Row {
	const over = !["preparing", "queued", "starting", "running", "waiting"].includes(status);
	return {
		id: `run-${ordinal}`,
		ordinal,
		status,
		startedAt: "2026-12-25T09:00:00.000Z",
		completedAt: over ? new Date(ENDED).toISOString() : null,
		...more,
	};
}

/** A snapshot of a thread with `runs` and what `more` of the projection says. */
export function snapshot(runs: readonly Row[], more: Row = {}) {
	return {
		snapshotSequence: 1,
		projection: {
			thread: { id: "thread-1", title: PRIVATE, activeProviderThreadId: "provider-1" },
			runs,
			subagents: [],
			providerThreads: [],
			runtimeRequests: [],
			messages: [{ role: "assistant", text: PRIVATE }],
			turnItems: [],
			...more,
		},
	};
}

/** A pending request of T3 kind `kind`. */
export const request = (id: string, kind: string, createdAt = "2026-12-25T09:30:00.000Z"): Row => ({
	id,
	kind,
	status: "pending",
	createdAt,
});

/** How many sessions a start picker lists: it has no search, so only the last active ones. */
export const START_SESSIONS_MAX = 50;

type SessionRow<Id extends string> = {
	readonly workspace: Id;
	readonly activity?: { readonly touchedAt: number } | undefined;
};

/** The last active sessions, newest first, and the `chosen` one last where it is not among them. */
export function startableSessions<Id extends string>(rows: readonly SessionRow<Id>[], chosen: Id | null): Id[] {
	const ids = [...rows]
		.sort((a, b) => (b.activity?.touchedAt ?? 0) - (a.activity?.touchedAt ?? 0))
		.slice(0, START_SESSIONS_MAX)
		.map((row) => row.workspace);
	return chosen === null || ids.includes(chosen) ? ids : [...ids, chosen];
}

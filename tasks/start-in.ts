// Where a task starts, as the pickers offer it: a new session, or one of the person's sessions, the last active first.

import { PI_WORKSPACE, type RolePlaceRow, RolePlaces, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld, useMessages, useNames } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { messages } from "./messages.ts";
import type { StartTarget } from "./own.ts";
import type { Option } from "./pick.tsx";
import { startableSessions } from "./start-sessions.ts";

/** A picker's value for a start target: `new`, or the session's id. */
export type StartValue = "new" | WorkspaceId;
export const startValue = (target: StartTarget): StartValue => target ?? "new";
export const targetOf = (value: StartValue): StartTarget => (value === "new" ? null : value);

export type StartSessions = {
	/** A new session, then the sessions; `chosen` is among them also once it can't be read any more. */
	options(chosen: StartTarget): Option<StartValue>[];
	name(target: StartTarget): string;
};

const PLACES = { under: PI_WORKSPACE, kind: SessionWorkspace.name, containers: false, makes: "", activity: true };
const LIST = ["list"] as const;
const NONE: readonly RolePlaceRow[] = [];

export function useStartSessions(): StartSessions {
	const { t } = useMessages(messages);
	const names = useNames();
	const hold = useHeld(RolePlaces, PLACES, LIST);
	const rows = hold.kind === "ready" ? hold.held.data.list.rows : NONE;
	const loading = hold.kind === "loading";
	return useMemo(() => {
		const labels = new Map(rows.map((row) => [row.workspace, names.place(row.kind, row.name)]));
		const name = (target: StartTarget) =>
			target === null ? t("newSession") : (labels.get(target) ?? (loading ? "…" : t("unavailable")));
		return {
			name,
			options: (chosen) => [
				{ value: "new", label: name(null) },
				...startableSessions(rows, chosen).map((value) => ({ value, label: name(value) })),
			],
		};
	}, [rows, loading, names, t]);
}

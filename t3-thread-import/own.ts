// What only this plugin's own facets use: the write into a session, on its worker, and the notice entry.

import { arr, method, obj, Session, SessionId, unknown } from "@earendil-works/pi-roam/v1";
import { CountsShape } from "./contract.ts";
import { threadImportPlugin } from "./plugin.ts";

/** Serves the import on a session's worker, for the server alone. */
export const SessionHistory = threadImportPlugin.remote("history", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** Appends `entries` (each a `HistoryEntry`) in order, those already there left out. */
		append: method(obj({ entries: arr(unknown()) })),
		/** What the session's transcript holds, counted from its stored entries. */
		counts: method(obj({}), CountsShape),
	},
});

export type NoticeData = { title: string; text: string; at: number };

/** Something the source app showed people: drawn in the transcript, never sent to a model. */
export const NoticeEntry = threadImportPlugin.entry<NoticeData>("notice");

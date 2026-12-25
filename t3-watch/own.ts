// What the plugin's worker and server facets share: a session's watches as its worker asks for them.

import {
	arr,
	bool,
	EpochMs,
	int,
	method,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { t3WatchPlugin } from "./plugin.ts";

/** A T3 Code thread's id, as T3's tools answer it. */
export const T3ThreadId = str({ min: 1, max: 400, pattern: "^\\S+$" });

/** What a watch is called in its wake-ups. */
export const WatchLabel = str({ min: 1, max: 200 });

/**
 * What a watched thread was last seen doing: `unknown` (T3 not read yet), `idle` (no run yet), `working`, `needs_input`
 * (a person or agent must answer), `background` (its run ended, its subagents work on) or `finishing` (it looks
 * finished; confirmed shortly).
 */
export const WatchStatus = oneOf("unknown", "idle", "working", "needs_input", "background", "finishing");

/** What a watched thread was last seen doing (see `WatchStatus`). */
export type WatchStatus = Static<typeof WatchStatus>;

/** A watch as `t3_list_watches` answers it; `problem`: why T3 could not be read last time. */
export const ListedWatch = obj({
	threadId: T3ThreadId,
	label: opt(WatchLabel),
	status: WatchStatus,
	url: str(),
	watchedSince: EpochMs,
	problem: opt(str()),
});

/** A watch as `t3_list_watches` answers it (see `ListedWatch`). */
export type ListedWatch = Static<typeof ListedWatch>;

/**
 * What `t3_watch` answers: whether a wake-up is coming (`watching: false`: the thread had finished already, nothing
 * more comes), the thread's status or outcome, its page and what to do next.
 */
export const WatchAnswer = obj({ watching: bool(), status: str(), url: str(), next: str() });

/** What `t3_watch` answers (see `WatchAnswer`). */
export type WatchAnswer = Static<typeof WatchAnswer>;

/** `t3_watch`'s arguments. */
export const WatchFields = {
	threadId: T3ThreadId,
	environmentId: opt(str({ min: 1, max: 200 })),
	label: opt(WatchLabel),
};

/** A session worker's own watches. The session comes from the worker's identity, never from its arguments. */
export const SessionWatches = t3WatchPlugin.remote("session-watches", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: {
		watch: method(obj(WatchFields), WatchAnswer),
		unwatch: method(obj({ threadId: T3ThreadId }), obj({ removed: int({ min: 0 }) })),
		list: method(obj({}), arr(ListedWatch)),
	},
});

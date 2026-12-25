// The watches at work: what `t3_watch` and the other tools do, and the passes that look at the watched threads and wake
// their sessions. It keeps nothing but failures in memory; the watches are the store's, so they outlive a restart.
//
// A wake-up is sent before its watch changes, with a request id made from the watch and the news. A crash between the
// two sends it again, and the session places a request id once: none is lost and none comes twice.

import { createHash, randomUUID } from "node:crypto";
import {
	type Context,
	type EpochMs,
	epochOf,
	invalid,
	isChordError,
	type PiRoamPrincipal,
	reportError,
	type Ctx as ServerCtx,
	type SessionId,
	sleep,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type { ListedWatch, WatchAnswer } from "./own.ts";
import type { ThreadRead } from "./t3-client.ts";
import {
	blindText,
	goneText,
	needsInputNext,
	needsInputText,
	settledNext,
	settledText,
	WATCHING_NEXT,
} from "./wake-texts.ts";
import { decide, NOTHING_SEEN, type WatchProgress } from "./watch-policy.ts";

type Ctx = ServerCtx<PiRoamPrincipal>;

/** A session's watch of a thread. A thread watched again gets a new watch in the old one's place. */
export type Watch = {
	readonly id: string;
	readonly session: SessionId;
	readonly threadId: string;
	readonly label?: string | undefined;
	readonly since: EpochMs;
	readonly progress: WatchProgress;
};

/** What the watcher works with. */
export type WatcherParts = {
	/** Where the watches are kept. */
	readonly store: {
		all(): readonly Watch[];
		/** Adds `watch`, in the place of `replaced`. */
		add(watch: Watch, replaced: readonly string[], ctx: Ctx): Promise<void>;
		/** Remembers what watch `id` saw; nothing when the watch went meanwhile. */
		progress(id: string, progress: WatchProgress, ctx: Ctx): Promise<void>;
		remove(ids: readonly string[], ctx: Ctx): Promise<void>;
	};
	readonly t3: {
		environmentId(signal?: AbortSignal): Promise<string | undefined>;
		threadUrl(threadId: string): string;
		read(threadId: string, now: number, signal?: AbortSignal): Promise<ThreadRead>;
	};
	/** Puts `text` in front of a session's main agent, once per `requestId`: `SessionControl.send`. */
	readonly wake: (
		session: SessionId,
		input: { text: string; requestId: string },
		context: Context,
	) => Promise<unknown>;
	readonly now: () => number;
};

/** How long the passes wait between two looks at the threads. */
export const POLL_MS = 5_000;

/** The longest a thread T3 can't be asked about waits for its next look. */
const BACKOFF_MAX_MS = 60_000;

/** After how many refusals of the token in a row the agent is told. */
const REFUSALS_TOLD = 3;

/** How long a session gets to take a wake-up (its worker may have to start) before the next pass tries again. */
const WAKE_MS = 60_000;

/** The most watches a session may have. */
const SESSION_MAX = 50;

/** The reads of a thread that failed in a row: how many, why the last did, and when to look again. */
type Failing = { readonly times: number; readonly why: string; readonly nextAt: number };

/** Watches T3 Code threads for sessions (see the file's head). */
export class Watcher {
	readonly #parts: WatcherParts;
	readonly #failing = new Map<string, Failing>();

	constructor(parts: WatcherParts) {
		this.#parts = parts;
	}

	/** Watches a thread for `session`, unless a look at it now shows that it finished already. */
	async watch(
		session: SessionId,
		{ threadId, environmentId, label }: { threadId: string; environmentId?: string; label?: string },
		ctx: Ctx,
	): Promise<WatchAnswer> {
		const { t3, store, now } = this.#parts;
		const here = await t3.environmentId(ctx.abortSignal);
		if (environmentId !== undefined && here !== undefined && environmentId !== here)
			throw invalid(
				"args",
				`t3-watch: only threads of T3 environment ${here} can be watched, not of ${environmentId}: follow that thread with mcp__t3__t3_thread_wait`,
			);
		const read = await t3.read(threadId, now(), ctx.abortSignal);
		const named = { threadId, url: t3.threadUrl(threadId), label };
		if (read.kind === "gone")
			throw invalid(
				"args",
				`t3-watch: T3 has no thread ${threadId}: pass the threadId that t3_thread_launch answered`,
			);
		const before = store.all().filter((watch) => watch.session === session);
		const replaced = before.filter((watch) => watch.threadId === threadId).map(({ id }) => id);
		const decision = read.kind === "seen" ? decide(NOTHING_SEEN, read.thread, now()) : undefined;
		if (decision?.kind === "settled") {
			await store.remove(replaced, ctx);
			return { watching: false, status: decision.outcome, url: named.url, next: settledNext(named) };
		}
		if (before.length - replaced.length >= SESSION_MAX)
			throw invalid(
				"args",
				`t3-watch: this session watches ${SESSION_MAX} threads already: end one with t3_unwatch`,
			);
		const progress = decision?.progress ?? NOTHING_SEEN;
		const watch = { id: randomUUID(), session, threadId, since: epochOf(now()), progress };
		await store.add(label === undefined ? watch : { ...watch, label }, replaced, ctx);
		const status = progress.status;
		if (read.kind === "failed")
			return { watching: true, status, url: named.url, next: `${read.why}; it is tried again. ${WATCHING_NEXT}` };
		const next = decision?.kind === "needs_input" ? needsInputNext(named, decision.request) : WATCHING_NEXT;
		return { watching: true, status, url: named.url, next };
	}

	/** Ends `session`'s watch of a thread; how many there were. */
	async unwatch(session: SessionId, threadId: string, ctx: Ctx): Promise<number> {
		const ids = this.#parts.store
			.all()
			.filter((watch) => watch.session === session && watch.threadId === threadId)
			.map(({ id }) => id);
		await this.#parts.store.remove(ids, ctx);
		return ids.length;
	}

	/** `session`'s watches, oldest first. */
	list(session: SessionId): ListedWatch[] {
		return this.#parts.store
			.all()
			.filter((watch) => watch.session === session)
			.toSorted((left, right) => left.since - right.since)
			.map(({ threadId, label, since, progress }) => {
				const problem = this.#failing.get(threadId)?.why;
				return {
					threadId,
					...(label === undefined ? {} : { label }),
					status: progress.status,
					url: this.#parts.t3.threadUrl(threadId),
					watchedSince: since,
					...(problem === undefined ? {} : { problem }),
				};
			});
	}

	/** Forgets the watches of a session that is gone. */
	async forget(session: SessionId, ctx: Ctx): Promise<void> {
		const ids = this.#parts.store.all().flatMap((watch) => (watch.session === session ? [watch.id] : []));
		await this.#parts.store.remove(ids, ctx);
	}

	/** Passes every `pollMs` until `ctx` ends; `anyWatch` resolves once there is a watch, so none means no timer. */
	async run(anyWatch: (ctx: Ctx) => Promise<unknown>, ctx: Ctx, pollMs = POLL_MS): Promise<void> {
		for (;;) {
			await anyWatch(ctx);
			await this.pass(ctx);
			await sleep(pollMs, ctx);
		}
	}

	/** One look at each watched thread that is due: a thread several sessions watch is read once. */
	async pass(ctx: Ctx): Promise<void> {
		const watches = Map.groupBy(this.#parts.store.all(), ({ threadId }) => threadId);
		for (const threadId of this.#failing.keys()) if (!watches.has(threadId)) this.#failing.delete(threadId);
		await Promise.all(
			[...watches].map(async ([threadId, watching]) => {
				if ((this.#failing.get(threadId)?.nextAt ?? 0) > this.#parts.now()) return;
				try {
					await this.#look(threadId, watching, ctx);
				} catch (error) {
					ctx.abortSignal?.throwIfAborted();
					// A wake-up that didn't get through (or a write that failed): the watch stands, the next look tries again.
					this.#failed(threadId, "a wake-up could not be delivered yet");
					reportError("t3-watch: a watch's news could not be delivered", error, ctx);
				}
			}),
		);
	}

	async #look(threadId: string, watching: readonly Watch[], ctx: Ctx): Promise<void> {
		const read = await this.#parts.t3.read(threadId, this.#parts.now(), ctx.abortSignal);
		if (read.kind === "failed") {
			const times = this.#failed(threadId, read.why);
			if (read.refused && times === REFUSALS_TOLD)
				await each(watching, (watch) => this.#tell(watch, "blind", blindText(this.#named(watch), read.why), ctx));
			return;
		}
		await each(watching, (watch) => this.#follow(watch, read, ctx));
		this.#failing.delete(threadId);
	}

	/** Tells `watch`'s session what is new in `read`, if anything is, and remembers it. */
	async #follow(watch: Watch, read: Exclude<ThreadRead, { kind: "failed" }>, ctx: Ctx): Promise<void> {
		const { store, now } = this.#parts;
		if (read.kind === "gone") {
			if (await this.#tell(watch, "gone", goneText(this.#named(watch)), ctx)) await store.remove([watch.id], ctx);
			return;
		}
		const decision = decide(watch.progress, read.thread, now());
		if (decision.kind === "settled") {
			const text = settledText(this.#named(watch), decision.outcome);
			if (await this.#tell(watch, `settled:${decision.run}`, text, ctx)) await store.remove([watch.id], ctx);
			return;
		}
		if (decision.kind === "needs_input") {
			const text = needsInputText(this.#named(watch), decision.request);
			if (!(await this.#tell(watch, `input:${decision.request.id}`, text, ctx))) return;
		}
		if (!sameProgress(watch.progress, decision.progress)) await store.progress(watch.id, decision.progress, ctx);
	}

	/** Sends `watch`'s session `text`, once per `news`; `false` when the watch, or its session's work, ended. */
	async #tell(watch: Watch, news: string, text: string, ctx: Ctx): Promise<boolean> {
		// Ended or replaced while T3 was read.
		if (!this.#parts.store.all().some(({ id }) => id === watch.id)) return false;
		const requestId = createHash("sha256")
			.update(JSON.stringify([watch.id, news]))
			.digest("hex");
		try {
			await this.#parts.wake(watch.session, { text, requestId }, withAbortSignal(AbortSignal.timeout(WAKE_MS), ctx));
			return true;
		} catch (error) {
			// An archived or removed session takes nothing more.
			if (!isChordError(error, "forbidden") && !isChordError(error, "gone")) throw error;
			await this.#parts.store.remove([watch.id], ctx);
			return false;
		}
	}

	/** Counts a failed look at `threadId` and puts the next one off, longer each time; how many failed in a row. */
	#failed(threadId: string, why: string): number {
		const times = (this.#failing.get(threadId)?.times ?? 0) + 1;
		const wait = Math.min(POLL_MS * 2 ** (times - 1), BACKOFF_MAX_MS);
		this.#failing.set(threadId, { times, why, nextAt: this.#parts.now() + wait });
		return times;
	}

	#named({ threadId, label }: Watch) {
		return { threadId, label, url: this.#parts.t3.threadUrl(threadId) };
	}
}

/** Runs `tell` for every watch, one's failure keeping none of the others from its news; then rejects with the first. */
async function each(watches: readonly Watch[], tell: (watch: Watch) => Promise<unknown>): Promise<void> {
	const failed = (await Promise.allSettled(watches.map(tell))).find(({ status }) => status === "rejected");
	if (failed?.status === "rejected") throw failed.reason;
}

const sameProgress = (left: WatchProgress, right: WatchProgress) => JSON.stringify(left) === JSON.stringify(right);

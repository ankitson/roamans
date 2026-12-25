// The watches' passes against a scripted T3, store and session: who is woken, how often, and when a watch ends.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT,
	type Ctx,
	forbidden,
	type PiRoamPrincipal,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import type { ThreadRead } from "../t3-client.ts";
import { readThread } from "../t3-thread.ts";
import { CONFIRM_MS } from "../watch-policy.ts";
import { POLL_MS, type Watch, Watcher } from "../watcher.ts";
import { ENDED, request, run, snapshot } from "./snapshots.ts";

// The watcher passes its context on and reads its signal; the scripted parts below never open anything with it.
const ctx = BACKGROUND_CONTEXT as Ctx<PiRoamPrincipal>;
const session = ids.session("s1");
const other = ids.session("s2");

let now: number;
let threads: Map<string, ThreadRead>;
let reads: string[];
let kept: Map<string, Watch>;
let woken: { session: string; text: string; requestId: string }[];
let wakeFails: Error | undefined;
let watcher: Watcher;

beforeEach(() => {
	now = ENDED;
	threads = new Map();
	reads = [];
	kept = new Map();
	woken = [];
	wakeFails = undefined;
	watcher = started();
});

/** A watcher on the same store: the first, or the one after a restart. */
function started(): Watcher {
	return new Watcher({
		store: {
			all: () => [...kept.values()],
			add: async (watch, replaced) => {
				for (const id of replaced) kept.delete(id);
				kept.set(watch.id, watch);
			},
			progress: async (id, progress) => {
				const watch = kept.get(id);
				if (watch !== undefined) kept.set(id, { ...watch, progress });
			},
			remove: async (gone) => {
				for (const id of gone) kept.delete(id);
			},
		},
		t3: {
			environmentId: async () => "env-1",
			threadUrl: (thread) => `https://t3.example/env-1/${thread}`,
			read: async (thread) => {
				reads.push(thread);
				return threads.get(thread) ?? { kind: "gone" };
			},
		},
		wake: async (to, input) => {
			if (wakeFails !== undefined) throw wakeFails;
			woken.push({ session: to, ...input });
		},
		now: () => now,
	});
}

/** T3 shows thread `thread` with `runs` from now on. */
function shows(thread: string, runs: Parameters<typeof snapshot>[0], more = {}) {
	threads.set(thread, { kind: "seen", thread: readThread(snapshot(runs, more), now)! });
}

const cannotRead = (refused: boolean): ThreadRead => ({ kind: "failed", refused, why: "T3 said no" });

/** A pass, one poll later. */
async function later(ms = POLL_MS) {
	now += ms;
	await watcher.pass(ctx);
}

describe("a thread that finishes", () => {
	for (const outcome of ["completed", "failed", "cancelled"])
		it(`wakes the session once when it ${outcome}, then is watched no more`, async () => {
			shows("t", [run(1, "running")]);
			const answer = await watcher.watch(session, { threadId: "t", label: "Fix\nCI" }, ctx);
			assert.deepEqual([answer.watching, answer.status], [true, "working"]);
			await later();
			assert.equal(woken.length, 0);
			shows("t", [run(1, outcome)]);
			await later();
			await later();
			assert.equal(woken.length, 1);
			assert.equal(woken[0]!.session, session);
			assert.match(woken[0]!.text, new RegExp(`"Fix CI" (was )?${outcome}\\.`));
			assert.match(woken[0]!.text, /mcp__t3__t3_thread_read\(\{ threadId: "t" \}\)/);
			assert.match(woken[0]!.text, /https:\/\/t3\.example\/env-1\/t$/);
			assert.deepEqual(watcher.list(session), []);
		});

	it("is told at once when it finished before t3_watch looked", async () => {
		shows("t", [run(1, "completed")]);
		const answer = await watcher.watch(session, { threadId: "t" }, ctx);
		assert.deepEqual([answer.watching, answer.status], [false, "completed"]);
		assert.match(answer.next, /t3_thread_read/);
		await later();
		assert.equal(woken.length, 0);
	});

	it("wakes when it finished while T3 could not be read at t3_watch", async () => {
		threads.set("t", cannotRead(false));
		const answer = await watcher.watch(session, { threadId: "t" }, ctx);
		assert.deepEqual([answer.watching, answer.status], [true, "unknown"]);
		shows("t", [run(1, "completed")]);
		await later();
		assert.equal(woken.length, 1);
	});

	it("waits for its background work and the run that work wakes", async () => {
		shows("t", [run(1, "completed")], { subagents: [{ id: "s", runId: "run-1", status: "running" }] });
		const answer = await watcher.watch(session, { threadId: "t" }, ctx);
		assert.deepEqual([answer.watching, answer.status], [true, "background"]);
		// The subagent ended; the run it wakes isn't recorded yet.
		shows("t", [run(1, "completed")]);
		await later();
		assert.equal(watcher.list(session)[0]!.status, "finishing");
		shows("t", [run(1, "completed"), run(2, "running")]);
		await later(CONFIRM_MS);
		assert.equal(woken.length, 0);
		shows("t", [run(1, "completed"), run(2, "completed")]);
		await later();
		assert.equal(woken.length, 1);
	});

	it("confirms an interruption, which T3's restart may continue", async () => {
		shows("t", [run(1, "running")]);
		await watcher.watch(session, { threadId: "t" }, ctx);
		shows("t", [run(1, "interrupted")]);
		await later();
		assert.equal(woken.length, 0);
		await later(CONFIRM_MS);
		assert.match(woken[0]!.text, /was interrupted/);
	});
});

describe("a thread that needs input", () => {
	const asking = (...requests: object[]) => shows("t", [run(1, "waiting")], { runtimeRequests: requests });

	it("wakes once per request, stays watched and wakes again when it finishes", async () => {
		shows("t", [run(1, "running")]);
		await watcher.watch(session, { threadId: "t" }, ctx);
		asking(request("q1", "user_input"));
		await later();
		await later();
		assert.equal(woken.length, 1);
		assert.match(woken[0]!.text, /needs input\. .*mcp__t3__t3_pending_request/);
		assert.equal(watcher.list(session)[0]!.status, "needs_input");
		shows("t", [run(1, "running")]);
		await later();
		assert.equal(watcher.list(session)[0]!.status, "working");
		asking(request("a2", "command"));
		await later();
		assert.equal(woken.length, 2);
		assert.match(woken[1]!.text, /approval, which only the user can give/);
		shows("t", [run(1, "completed")]);
		await later();
		assert.equal(woken.length, 3);
		assert.match(woken[2]!.text, /completed/);
		assert.deepEqual(watcher.list(session), []);
	});

	it("doesn't wake for the request t3_watch itself answered", async () => {
		asking(request("q1", "user_input"));
		const answer = await watcher.watch(session, { threadId: "t" }, ctx);
		assert.deepEqual([answer.watching, answer.status], [true, "needs_input"]);
		assert.match(answer.next, /mcp__t3__t3_pending_request/);
		await later();
		assert.equal(woken.length, 0);
	});

	it("doesn't wake again for one request when another is answered", async () => {
		shows("t", [run(1, "running")]);
		await watcher.watch(session, { threadId: "t" }, ctx);
		asking(request("q1", "user_input"), request("q2", "user_input"));
		await later();
		asking(request("q1", "user_input"));
		await later();
		assert.equal(woken.length, 1);
	});
});

describe("when something fails", () => {
	it("keeps the watch while T3 can't be read, asking less and less often", async () => {
		shows("t", [run(1, "running")]);
		await watcher.watch(session, { threadId: "t" }, ctx);
		threads.set("t", cannotRead(false));
		reads = [];
		for (let i = 0; i < 24; i++) await later();
		assert.ok(reads.length <= 6, `${reads.length} reads in two minutes`);
		assert.equal(watcher.list(session)[0]!.problem, "T3 said no");
		assert.equal(woken.length, 0);
		shows("t", [run(1, "completed")]);
		await later(60_000);
		assert.equal(woken.length, 1);
	});

	it("tells the agent once that T3 refuses the token, and goes on once it doesn't", async () => {
		shows("t", [run(1, "running")]);
		await watcher.watch(session, { threadId: "t" }, ctx);
		threads.set("t", cannotRead(true));
		for (let i = 0; i < 10; i++) await later(60_000);
		assert.equal(woken.length, 1);
		assert.match(woken[0]!.text, /token must be renewed/);
		shows("t", [run(1, "completed")]);
		await later(60_000);
		assert.equal(woken.length, 2);
	});

	it("ends the watch of a deleted thread and says so", async () => {
		shows("t", [run(1, "running")]);
		await watcher.watch(session, { threadId: "t" }, ctx);
		threads.delete("t");
		await later();
		await later();
		assert.equal(woken.length, 1);
		assert.match(woken[0]!.text, /no longer exists/);
		assert.equal(kept.size, 0);
	});

	it("sends a wake-up that didn't get through again under the same request id", async () => {
		shows("t", [run(1, "running")]);
		await watcher.watch(session, { threadId: "t" }, ctx);
		shows("t", [run(1, "completed")]);
		wakeFails = new Error("the worker didn't start");
		await later();
		assert.equal(kept.size, 1);
		wakeFails = undefined;
		await later(60_000);
		assert.equal(woken.length, 1);
		assert.equal(kept.size, 0);
	});

	it("drops the watches of a session whose work ended", async () => {
		shows("t", [run(1, "running")]);
		await watcher.watch(session, { threadId: "t" }, ctx);
		shows("t", [run(1, "completed")]);
		wakeFails = forbidden("this session's work ended");
		await later();
		assert.equal(kept.size, 0);
	});
});

describe("the watches", () => {
	it("outlive a restart, with what the agent was told", async () => {
		shows("t", [run(1, "running")], { runtimeRequests: [request("q1", "user_input")] });
		await watcher.watch(session, { threadId: "t" }, ctx);
		watcher = started();
		await later();
		assert.equal(woken.length, 0);
		shows("t", [run(1, "completed")]);
		await later();
		assert.equal(woken.length, 1);
	});

	it("resend a wake-up cut off by a crash under the same request id", async () => {
		shows("t", [run(1, "running")]);
		await watcher.watch(session, { threadId: "t" }, ctx);
		const before = new Map(kept);
		shows("t", [run(1, "completed")]);
		await later();
		// The crash: sent, but the watch's end was never written.
		kept = before;
		watcher = started();
		await later();
		assert.equal(woken.length, 2);
		assert.equal(woken[0]!.requestId, woken[1]!.requestId, "the session places it once");
	});

	it("are each session's own, and a thread two sessions watch is read once", async () => {
		shows("t", [run(1, "running")]);
		await watcher.watch(session, { threadId: "t" }, ctx);
		await watcher.watch(other, { threadId: "t" }, ctx);
		reads = [];
		assert.equal(await watcher.unwatch(ids.session("s3"), "t", ctx), 0);
		shows("t", [run(1, "completed")]);
		await later();
		assert.deepEqual(reads, ["t"]);
		assert.deepEqual(woken.map((wake) => wake.session).toSorted(), [session, other]);
	});

	it("are replaced when the thread is watched again, and end with t3_unwatch or their session", async () => {
		shows("t", [run(1, "running")]);
		await watcher.watch(session, { threadId: "t", label: "One" }, ctx);
		await watcher.watch(session, { threadId: "t", label: "Two" }, ctx);
		assert.deepEqual(
			watcher.list(session).map(({ label }) => label),
			["Two"],
		);
		assert.equal(await watcher.unwatch(session, "t", ctx), 1);
		await watcher.watch(session, { threadId: "t" }, ctx);
		await watcher.forget(session, ctx);
		assert.equal(kept.size, 0);
	});

	it("refuse an unknown thread and another environment's", async () => {
		await assert.rejects(watcher.watch(session, { threadId: "nowhere" }, ctx), /T3 has no thread nowhere/);
		await assert.rejects(
			watcher.watch(session, { threadId: "t", environmentId: "env-2" }, ctx),
			/only threads of T3 environment env-1/,
		);
		assert.equal(kept.size, 0);
	});

	it("are polled only while there are any", async () => {
		const end = new AbortController();
		const live = withAbortSignal(end.signal, ctx) as Ctx<PiRoamPrincipal>;
		let empty = Promise.withResolvers<void>();
		let waits = 0;
		const running = watcher.run(
			async () => {
				if (kept.size > 0) return;
				waits++;
				await Promise.race([
					empty.promise,
					new Promise((_, reject) => end.signal.addEventListener("abort", reject)),
				]);
			},
			live,
			1,
		);
		await new Promise((resolve) => setTimeout(resolve, 20));
		assert.deepEqual([waits, reads.length], [1, 0], "no look without a watch");
		shows("t", [run(1, "completed")]);
		kept.set("w", {
			id: "w",
			session,
			threadId: "t",
			since: ids.epochMs(now),
			progress: { status: "working", told: [], finishing: null },
		});
		const first = empty;
		empty = Promise.withResolvers();
		first.resolve();
		await new Promise((resolve) => setTimeout(resolve, 50));
		assert.deepEqual([waits, reads.length, woken.length], [2, 1, 1], "one look, then none again");
		end.abort();
		await running.catch(() => {});
	});
});

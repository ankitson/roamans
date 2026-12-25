// What a thread does, read from T3's snapshot.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_MAX_MS, readThread } from "../t3-thread.ts";
import { ENDED, request, run, snapshot } from "./snapshots.ts";

const state = (value: unknown, now = ENDED) => readThread(value, now)?.state;

describe("a thread's state", () => {
	it("is idle before its first run", () => {
		assert.equal(state(snapshot([])), "idle");
	});

	for (const status of ["preparing", "queued", "starting", "running", "waiting"])
		it(`is working while a run is ${status}`, () => {
			assert.equal(state(snapshot([run(1, "completed"), run(2, status)])), "working");
		});

	for (const outcome of ["completed", "failed", "interrupted", "cancelled", "rolled_back"])
		it(`is settled once its last run is ${outcome}`, () => {
			const seen = readThread(snapshot([run(2, outcome), run(1, "completed")]), ENDED);
			assert.deepEqual(seen, { state: "settled", run: "run-2", outcome, requests: [] });
		});

	it("leaves out a queued message a person holds back", () => {
		assert.equal(state(snapshot([run(1, "completed"), run(2, "queued", { queueHeld: true })])), "settled");
	});

	it("is the earlier run's when a queued message was steered into it", () => {
		const seen = readThread(snapshot([run(1, "completed"), run(2, "cancelled", { startedAt: null })]), ENDED);
		assert.deepEqual(seen, { state: "settled", run: "run-1", outcome: "completed", requests: [] });
	});

	it("is unknown for an answer of another form", () => {
		for (const other of [undefined, null, "<html>", {}, { projection: {} }, { projection: { runs: [{}] } }])
			assert.equal(readThread(other, ENDED), undefined);
	});
});

describe("work that outlives its run", () => {
	const done = [run(1, "completed")];
	const tasks = (...pendingBackgroundTasks: object[]) => ({
		providerThreads: [
			{ id: "provider-0", pendingBackgroundTasks: [{ taskId: "old", kind: "subagent" }] },
			{ id: "provider-1", pendingBackgroundTasks },
		],
	});

	it("holds a completed run while a subagent works", () => {
		const subagents = [{ id: "s", runId: "run-1", status: "running" }];
		assert.equal(state(snapshot(done, { subagents })), "background");
		assert.equal(state(snapshot(done, tasks({ taskId: "t", kind: "subagent" }))), "background");
	});

	it("doesn't hold it for ended subagents, a rolled back run's, or an earlier provider conversation's", () => {
		assert.equal(state(snapshot(done, { subagents: [{ id: "s", runId: "run-1", status: "completed" }] })), "settled");
		const undone = [run(1, "rolled_back"), run(2, "completed")];
		assert.equal(state(snapshot(undone, { subagents: [{ id: "s", runId: "run-1", status: "running" }] })), "settled");
		assert.equal(state(snapshot(done, tasks())), "settled");
	});

	it("holds it for a command only when the agent awaits it", () => {
		assert.equal(state(snapshot(done, tasks({ taskId: "t", kind: "command" }))), "settled");
		assert.equal(state(snapshot(done, tasks({ taskId: "t", kind: "command", awaited: true }))), "background");
	});

	it("never holds a failed run, nor a completed one for good", () => {
		const subagents = [{ id: "s", runId: "run-1", status: "running" }];
		assert.equal(state(snapshot([run(1, "failed")], { subagents })), "settled");
		assert.equal(state(snapshot(done, { subagents }), ENDED + BACKGROUND_MAX_MS), "settled");
	});
});

describe("what waits for an answer", () => {
	const running = [run(1, "running")];

	it("is a question or an approval, newest first, once pending", () => {
		const runtimeRequests = [
			request("q", "user_input", "2026-12-25T09:30:00.000Z"),
			request("a", "command", "2026-12-25T09:40:00.000Z"),
			{ ...request("old", "command"), status: "resolved" },
		];
		assert.deepEqual(readThread(snapshot(running, { runtimeRequests }), ENDED)?.requests, [
			{ id: "a", kind: "approval" },
			{ id: "q", kind: "question" },
		]);
	});

	it("is a secret or link card its run waits for, and a sign-in the agent marked", () => {
		const card = (id: string, runId: string, status = "waiting") => ({ id, type: "secret_request", runId, status });
		const turnItems = [card("now", "run-1"), card("past", "run-0"), card("saved", "run-1", "completed")];
		const providerThreads = [
			{ id: "provider-1", pendingBackgroundTasks: [{ taskId: "login", kind: "command", needsUserAction: true }] },
		];
		assert.deepEqual(readThread(snapshot(running, { turnItems, providerThreads }), ENDED)?.requests, [
			{ id: "now", kind: "card" },
			{ id: "login", kind: "card" },
		]);
	});
});

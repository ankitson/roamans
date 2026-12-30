import assert from "node:assert/strict";
import { it } from "node:test";
import { START_SESSIONS_MAX, startableSessions } from "../start-sessions.ts";

const row = (workspace: string, touchedAt: number) => ({ workspace, activity: { touchedAt } });

it("lists the last active sessions first, and the chosen one also when it is not among them", () => {
	assert.deepEqual(startableSessions([row("old", 1), row("new", 3), row("mid", 2)], "mid"), ["new", "mid", "old"]);
	assert.deepEqual(startableSessions([row("a", 1)], "gone"), ["a", "gone"]);
	const many = Array.from({ length: START_SESSIONS_MAX + 5 }, (_, i) => row(`s${i}`, i));
	const listed = startableSessions(many, "s0");
	assert.equal(listed.length, START_SESSIONS_MAX + 1);
	assert.equal(listed.at(-1), "s0");
	assert.equal(startableSessions(many, null).length, START_SESSIONS_MAX);
});

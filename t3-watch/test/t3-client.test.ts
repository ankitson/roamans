// The client against a stand-in T3: the headers it sends, what it makes of each answer, and that the token never shows.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { T3Client } from "../t3-client.ts";
import { ENDED, run, snapshot } from "./snapshots.ts";
import { type StandInT3, standInT3 } from "./stand-in-t3.ts";

let t3: StandInT3;
let folder: string;
let tokenFile: string;
let client: T3Client;
beforeEach(async () => {
	t3 = await standInT3();
	folder = await mkdtemp(join(tmpdir(), "t3-watch-"));
	tokenFile = join(folder, "token");
	await writeFile(tokenFile, `${t3.token}\n`);
	client = new T3Client(() => ({ apiUrl: t3.url, webUrl: "https://t3.example", tokenFile }));
});
afterEach(async () => {
	await t3.close();
	await rm(folder, { recursive: true, force: true });
});

it("reads a thread with the token and the protocol T3 names", async () => {
	t3.protocol = 7;
	t3.threads.set("thread-1", snapshot([run(1, "completed")]));
	const read = await client.read("thread-1", ENDED);
	assert.deepEqual(read, {
		kind: "seen",
		thread: { state: "settled", run: "run-1", outcome: "completed", requests: [] },
	});
	assert.deepEqual(t3.asked, ["thread-1"], "one thread, no list");
});

it("follows a T3 updated to another protocol", async () => {
	t3.threads.set("thread-1", snapshot([]));
	assert.equal((await client.read("thread-1", ENDED)).kind, "seen");
	t3.protocol = 3;
	assert.equal((await client.read("thread-1", ENDED)).kind, "failed");
	assert.equal((await client.read("thread-1", ENDED)).kind, "seen");
});

it("tells a thread that is gone from any other 404", async () => {
	assert.deepEqual(await client.read("nowhere", ENDED), { kind: "gone" });
	assert.equal(client.threadUrl("nowhere"), "https://t3.example/env-1/nowhere", "its link still names it");
	t3.failing = 404;
	assert.deepEqual(await client.read("nowhere", ENDED), {
		kind: "failed",
		refused: false,
		why: "T3 answered HTTP 404",
	});
});

it("says why T3 could not be read, never the token", async () => {
	t3.threads.set("thread-1", snapshot([]));
	await writeFile(tokenFile, "another-token");
	const refused = await client.read("thread-1", ENDED);
	assert.deepEqual(refused, { kind: "failed", refused: true, why: "T3 refused the watch token (HTTP 401)" });
	await writeFile(tokenFile, t3.token);
	assert.equal((await client.read("thread-1", ENDED)).kind, "seen", "a rotated token is used at once");
	await rm(tokenFile);
	const missing = await client.read("thread-1", ENDED);
	assert.deepEqual(missing, {
		kind: "failed",
		refused: true,
		why: "the T3 watch token file is missing or unreadable",
	});
	await writeFile(tokenFile, t3.token);
	await t3.close();
	const down = await client.read("thread-1", ENDED);
	assert.deepEqual(down, { kind: "failed", refused: false, why: "T3 could not be reached" });
});

it("links a thread by T3's web route, once T3 named its environment", async () => {
	assert.equal(client.threadUrl("thread-1"), "https://t3.example");
	assert.equal(await client.environmentId(), "env-1");
	assert.equal(client.threadUrl("thread:1/a b"), "https://t3.example/env-1/thread%3A1%2Fa%20b");
});

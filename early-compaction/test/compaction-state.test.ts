// The switch's state against Durable's own rules, and what a press writes.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { CompactionSettings } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { compactionState, contextTokensOf, withCompaction } from "../compaction-state.ts";

const LIMIT = 200_000;
const large = { key: "gateway/million", contextWindow: 1_000_000 };
const small = { key: "gateway/small", contextWindow: 128_000 };

it("is due from the size a background compaction starts at", () => {
	assert.equal(compactionState(null, large, 167_232, LIMIT), "on");
	assert.equal(compactionState(null, large, 167_233, LIMIT), "due");
	assert.equal(compactionState(null, small, 78_848, LIMIT), "on");
	assert.equal(compactionState(null, small, 78_849, LIMIT), "due");
	assert.equal(compactionState(null, large, undefined, LIMIT), "on");
	assert.equal(compactionState(null, undefined, 900_000, LIMIT), "on");
});

it("follows this Pi's limit", () => {
	assert.equal(compactionState(null, large, 267_232, 300_000), "on");
	assert.equal(compactionState(null, large, 267_233, 300_000), "due");
	assert.equal(compactionState(null, large, 900_000, undefined), "on");
});

it("ranks a conversation's own settings as Durable does", () => {
	// The plugin's limit for a model beats the conversation's general one, which counts for a small model.
	const general = { reserveTokens: 500_000 };
	assert.equal(compactionState(general, large, 160_000, LIMIT), "on");
	assert.equal(compactionState({ reserveTokens: 60_000 }, small, 40_000, LIMIT), "due");
	// The conversation's own for this model beats both.
	assert.equal(
		compactionState({ modelOverrides: { [large.key]: { reserveTokens: 100_000 } } }, large, 300_000, LIMIT),
		"on",
	);
	assert.equal(compactionState({ enabled: false }, large, 300_000, LIMIT), "off");
	assert.equal(
		compactionState({ enabled: true, modelOverrides: { [large.key]: { enabled: false } } }, large, 0, LIMIT),
		"off",
	);
	assert.equal(
		compactionState({ enabled: false, modelOverrides: { [large.key]: { enabled: true } } }, large, 0, LIMIT),
		"on",
	);
});

it("switches for every model and keeps the other fields", () => {
	assert.deepEqual(withCompaction(null, false), { enabled: false });
	const own: CompactionSettings = {
		enabled: true,
		keepRecentTokens: 5,
		modelOverrides: { [large.key]: { enabled: true, reserveTokens: 7 } },
	};
	const off = withCompaction(own, false);
	assert.deepEqual(off, {
		enabled: false,
		keepRecentTokens: 5,
		modelOverrides: { [large.key]: { reserveTokens: 7 } },
	});
	assert.equal(compactionState(off, large, 0, LIMIT), "off");
	assert.equal(compactionState(withCompaction(off, true), large, 0, LIMIT), "on");
});

it("measures the context by the newest answer and what came after it", () => {
	const usage = { totalTokens: 1_000 };
	const answer = { model: [{ role: "assistant", content: [], stopReason: "stop", usage }] };
	const failed = { model: [{ role: "assistant", content: [], stopReason: "error", usage: { totalTokens: 9 } }] };
	const said = { model: [{ role: "user", content: "x".repeat(35) }] };
	const summary = { head: 1, model: [{ role: "user", content: "summary" }] };
	const tokens = (...entries: object[]) => contextTokensOf(entries as unknown as EntryRecord[]);
	assert.equal(tokens(), undefined);
	assert.equal(tokens(said, answer, said, failed), 1_010);
	assert.equal(tokens(answer, summary, said), undefined);
	assert.equal(tokens(answer, summary, said, answer), 1_000);
	const emptied = {
		model: [{ role: "user", content: [{ type: "text", text: "", emptied: { type: "text", chars: 350 } }] }],
	};
	assert.equal(tokens(answer, emptied), 1_100);
});

// What a conversation goes by, and the sizes at which its context is compacted or handed off.
import assert from "node:assert/strict";
import { it } from "node:test";
import { CompactionLimits } from "../compaction-limits.ts";
import { compactionState } from "../compaction-state.ts";
import { contextPlan, declinesCompaction, isDue } from "../context-plan.ts";
import { type ContextDefaults, NO_OVERRIDES, resolveSettings } from "../context-settings.ts";

const million = { key: "gateway/million", contextWindow: 1_000_000 };
const window = (contextWindow: number) => ({ key: "gateway/model", contextWindow });
const handoff = { mode: "handoff", tokens: 200_000 } as const;
const compact = { mode: "compact", tokens: 200_000 } as const;

it("resolves a conversation's own settings over this Pi's defaults, one by one", () => {
	const defaults: ContextDefaults = { tokens: 200_000, mode: "compact", handoffInstructions: "Default." };
	assert.deepEqual(resolveSettings(defaults), defaults);
	assert.deepEqual(resolveSettings(defaults, NO_OVERRIDES), defaults);
	assert.deepEqual(resolveSettings(defaults, { ...NO_OVERRIDES, mode: "handoff" }), { ...defaults, mode: "handoff" });
	assert.deepEqual(resolveSettings({ ...defaults, mode: "handoff" }, { ...NO_OVERRIDES, mode: "compact" }), defaults);
	assert.deepEqual(resolveSettings(defaults, { mode: "inherit", tokens: 300_000, handoffInstructions: "Own." }), {
		tokens: 300_000,
		mode: "compact",
		handoffInstructions: "Own.",
	});
});

it("keeps Durable's own limit behind a handoff", () => {
	// 1M less Durable's reserve, and its background compaction 32,768 before.
	const plan = contextPlan(null, million, handoff, true);
	assert.deepEqual(plan, { kind: "handoff", handoffAt: 200_000, background: 950_848, limit: 983_616 });
	assert.equal(isDue(plan, 199_999), false);
	assert.equal(isDue(plan, 200_000), true);
	assert.deepEqual(contextPlan(null, million, compact, true), {
		kind: "compact",
		background: 167_232,
		limit: 200_000,
	});
});

it("asks for a handoff before the safety net compacts a small window, and never in one too small", () => {
	for (const contextWindow of [128_000, 200_000, 262_144]) {
		const plan = contextPlan(null, window(contextWindow), { ...handoff, tokens: 1_000_000 }, true);
		assert.ok(plan.kind === "handoff");
		assert.equal(plan.background, contextWindow - 16_384 - 32_768);
		assert.equal(plan.handoffAt, plan.background - 16_384);
	}
	assert.equal(contextPlan(null, window(115_536), handoff, true).kind, "handoff");
	assert.equal(contextPlan(null, window(115_535), handoff, true).kind, "compact");
});

it("compacts at the limit when the agent has no handoff tool, and does nothing when off", () => {
	assert.deepEqual(contextPlan(null, million, handoff, false), contextPlan(null, million, compact, false));
	for (const settings of [handoff, compact]) {
		assert.deepEqual(contextPlan({ enabled: false }, million, settings, true), { kind: "off" });
		const modelOff = { modelOverrides: { [million.key]: { enabled: false } } };
		assert.deepEqual(contextPlan(modelOff, million, settings, true), { kind: "off" });
	}
});

it("counts a conversation's own compaction settings into the safety net", () => {
	const own = { modelOverrides: { [million.key]: { reserveTokens: 700_000, backgroundTokens: 10_000 } } };
	assert.deepEqual(contextPlan(own, million, { ...handoff, tokens: 400_000 }, true), {
		kind: "handoff",
		handoffAt: 273_616,
		background: 290_000,
		limit: 300_000,
	});
});

it("declines a compaction only below what the conversation's own plan starts one at", () => {
	const handsOff = contextPlan(null, million, handoff, true);
	assert.equal(declinesCompaction(handsOff, 200_000, 250_000), true);
	assert.equal(declinesCompaction(handsOff, 200_000, 950_848), true);
	assert.equal(declinesCompaction(handsOff, 200_000, 950_849), false);
	const own = contextPlan(null, million, compact, true);
	// Started at its own limit: never, however the sizes were estimated. At another conversation's lower one: until its own.
	assert.equal(declinesCompaction(own, 200_000, 100), false);
	assert.equal(declinesCompaction(own, 100_000, 150_000), true);
	assert.equal(declinesCompaction(own, 100_000, 167_233), false);
	assert.equal(declinesCompaction({ kind: "off" }, 100_000, 100), false);
});

it("holds the lowest limit of a model's running conversations", () => {
	const limits = new CompactionLimits();
	limits.learn("p/million", 1_000_000);
	const limit = () => limits.limitOf("p/million");
	assert.equal(limit(), 200_000);
	limits.hold(1, "p/million", undefined);
	assert.deepEqual(limits.modelOverrides, {});
	assert.equal(limit(), 983_616);
	limits.hold(2, "p/million", 300_000);
	limits.hold(3, "p/million", 100_000);
	limits.hold(4, "p/other", 50_000);
	assert.equal(limit(), 100_000);
	limits.compactAt(250_000);
	assert.equal(limit(), 100_000);
	limits.release(3);
	assert.equal(limit(), 300_000);
	limits.hold(2, "p/other", 300_000);
	assert.equal(limit(), 983_616);
	limits.release(1);
	assert.equal(limit(), 250_000);
});

it("shows a handoff as due from its own size on", () => {
	assert.equal(compactionState(null, million, 199_999, 200_000, "handoff"), "on");
	assert.equal(compactionState(null, million, 200_000, 200_000, "handoff"), "due");
	assert.equal(compactionState({ enabled: false }, million, 300_000, 200_000, "handoff"), "off");
	assert.equal(compactionState(null, undefined, 300_000, 200_000, "handoff"), "on");
});

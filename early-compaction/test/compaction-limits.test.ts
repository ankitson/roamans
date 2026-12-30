import assert from "node:assert/strict";
import { it } from "node:test";
import { CompactionLimits } from "../compaction-limits.ts";

it("puts the limit of a large window at 200K and leaves a smaller one to Durable", () => {
	const limits = new CompactionLimits();
	limits.learn("p/million", 1_000_000);
	limits.learn("p/mid", 272_000);
	limits.learn("p/small", 200_000);
	assert.deepEqual(limits.modelOverrides, {
		"p/million": { reserveTokens: 800_000 },
		"p/mid": { reserveTokens: 72_000 },
	});
	assert.ok(limits.knows("p/small"));
	assert.ok(!limits.knows("p/other"));
});

it("follows a window that changes, in the object Durable holds", () => {
	const limits = new CompactionLimits();
	const held = limits.modelOverrides;
	limits.learn("p/model", 1_000_000);
	assert.deepEqual(held, { "p/model": { reserveTokens: 800_000 } });
	limits.learn("p/model", 128_000);
	assert.deepEqual(held, {});
});

it("moves every model to a new limit, those learned later too", () => {
	const limits = new CompactionLimits();
	const held = limits.modelOverrides;
	limits.learn("p/million", 1_000_000);
	limits.learn("p/mid", 272_000);
	limits.compactAt(300_000);
	assert.deepEqual(held, { "p/million": { reserveTokens: 700_000 } });
	limits.compactAt(100_000);
	limits.learn("p/small", 200_000);
	assert.deepEqual(held, {
		"p/million": { reserveTokens: 900_000 },
		"p/mid": { reserveTokens: 172_000 },
		"p/small": { reserveTokens: 100_000 },
	});
});

// Only a browser that asked has the Pi's page isolated.
import assert from "node:assert/strict";
import { it } from "node:test";
import { asksIsolation } from "../isolation.ts";

it("reads the browser's own cookie and no lookalike", () => {
	assert.equal(asksIsolation("a=b; iso=1; c=d", "iso"), true);
	for (const cookies of [null, "", "iso=0", "xiso=1", "iso=11", "a=iso=1"])
		assert.equal(asksIsolation(cookies, "iso"), false);
});

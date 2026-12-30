import assert from "node:assert/strict";
import { it } from "node:test";
import { limitText, parseLimit } from "../limit-text.ts";

it("reads what people type and refuses what is no allowed limit", () => {
	for (const text of ["200K", "200k", " 200 K ", "200000", "200,000", "0.2M"])
		assert.equal(parseLimit(text), 200_000, text);
	assert.equal(parseLimit("100K"), 100_000);
	assert.equal(parseLimit("10M"), 10_000_000);
	for (const text of ["", "200", "99K", "11M", "-200K", "200G", "lots"])
		assert.equal(parseLimit(text), undefined, text);
});

it("shows a limit exactly, as the field reads it back", () => {
	assert.equal(limitText(200_000), "200K");
	assert.equal(limitText(1_500_000), "1.5M");
	for (const tokens of [100_000, 128_500, 262_144, 1_000_000, 1_048_576, 1_250_000])
		assert.equal(parseLimit(limitText(tokens)), tokens);
});

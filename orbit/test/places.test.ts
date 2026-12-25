// Where planets go: each has a place of its own, the first on the innermost orbit.
import assert from "node:assert/strict";
import { it } from "node:test";
import { placesOf } from "../scene.ts";

it("gives every planet a place of its own", () => {
	for (const count of [0, 1, 3, 7, 8, 20, 48]) {
		const places = placesOf(count);
		assert.equal(places.length, count);
		assert.equal(new Set(places.map(({ ring, at }) => `${ring}:${at}`)).size, count);
		if (count > 0) assert.deepEqual(places[0], { ring: 1, at: 0, of: 1 });
	}
});

it("gives a few planets an orbit each, and packs many", () => {
	assert.equal(placesOf(5).at(-1)?.ring, 5);
	assert.ok(placesOf(48).at(-1)!.ring <= 10);
});

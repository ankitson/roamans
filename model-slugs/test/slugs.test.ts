// Which slugs a search offers, and the search and entries around them.
import assert from "node:assert/strict";
import { it } from "node:test";
import { modelEntry } from "../model-entry.ts";
import { meansSlug, slugOffers } from "../slugs.ts";

const model = (id: string) => ({ model: id });
const bifrost = { provider: "bifrost", models: ["openrouter/openai/gpt-oss-20b", "openai/gpt-5"].map(model) };
const router = { provider: "router", models: [model("openai/gpt-oss-20b")] };

it("completes a variant of a listed model, and offers the text as typed elsewhere", () => {
	assert.deepEqual(slugOffers("openai/gpt-oss-20b:nitro", [bifrost]), [
		{ provider: "bifrost", slug: "openrouter/openai/gpt-oss-20b:nitro", base: "openrouter/openai/gpt-oss-20b" },
	]);
	assert.deepEqual(slugOffers("openai/gpt-5:free", [router, bifrost]), [
		{ provider: "bifrost", slug: "openai/gpt-5:free", base: "openai/gpt-5" },
		{ provider: "router", slug: "openai/gpt-5:free" },
	]);
	assert.deepEqual(slugOffers(" new/model ", [router]), [{ provider: "router", slug: "new/model" }]);
});

it("offers nothing for a listed slug, words or what no slug has", () => {
	for (const typed of ["openai/gpt-5", "gpt oss", "", "a\u0000b", "x".repeat(201)])
		assert.deepEqual(slugOffers(typed, [bifrost, router]), []);
	// A part of a name with matches is a search; what only slugs have is one.
	assert.deepEqual(["gpt", "gpt-oss", "gpt-5", "openai/g", "x:free"].map(meansSlug), [false, false, true, true, true]);
});

it("copies the listed model's entry, a free variant's without its price", () => {
	const base = {
		id: "x/y",
		name: "Y · OR",
		reasoning: true,
		contextWindow: 9,
		cost: { input: 1 },
		api: "a",
		baseUrl: "b",
	};
	assert.deepEqual(modelEntry("x/y:nitro", base), { ...base, id: "x/y:nitro", name: "Y · OR :nitro" });
	const { cost: _, ...unpriced } = base;
	assert.deepEqual(modelEntry("x/y:free", base), { ...unpriced, id: "x/y:free", name: "Y · OR :free" });
	const alone = modelEntry("new", undefined, base);
	assert.deepEqual([alone.id, alone.api, alone.baseUrl, alone.contextWindow], ["new", "a", "b", 128_000]);
});

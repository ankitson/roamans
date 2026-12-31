// The model entry a typed slug gets: pi's custom model, copied from the listed model it is a variant of.

import { variantName } from "./slugs.ts";

/** A model as models.json has it (pi's open shape). */
export type ModelEntry = Record<string, unknown>;

/** What a slug without a listed model gets: careful limits every current model has. */
const UNKNOWN_MODEL = { reasoning: false, input: ["text"], contextWindow: 128_000, maxTokens: 16_384 };

/**
 * The entry of `slug`: `base`'s with its id and name replaced. Without one, defaults, with the API and address the
 * provider's first model has (`first`), as an entry may name them per model alone.
 */
export function modelEntry(slug: string, base: ModelEntry | undefined, first?: ModelEntry): ModelEntry {
	if (base !== undefined) {
		const { cost, ...rest } = base;
		const name = variantName(slug, typeof base.name === "string" ? base.name : String(base.id));
		// A free variant costs nothing; another one's price is not known better than its model's.
		const priced = cost === undefined || slug.endsWith(":free") ? {} : { cost };
		return { ...rest, ...priced, id: slug, name };
	}
	const route: ModelEntry = {};
	for (const field of ["api", "baseUrl"]) if (first?.[field] !== undefined) route[field] = first[field];
	return { id: slug, name: slug, ...route, ...UNKNOWN_MODEL };
}

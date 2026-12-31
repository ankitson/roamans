// The slugs people typed, one remote for this Pi: which providers take one from the caller, adding and removing one.

import { arr, bool, method, obj, opt, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { type ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { modelSlugsPlugin } from "./plugin.ts";
import { SLUG_MAX, SLUG_PATTERN } from "./slugs.ts";

/** A model id as it may be typed: printable ASCII without spaces. */
export const Slug = str<ModelId>({ min: 1, max: SLUG_MAX, pattern: SLUG_PATTERN.source });

/** A slug added to a provider; `file`: its provider is kept from models.json. */
export const TypedSlug = obj({ provider: ProviderId, slug: Slug, file: bool() });
export type TypedSlug = Static<typeof TypedSlug>;

const OneSlug = { provider: ProviderId, slug: Slug };

export const ModelSlugs = modelSlugsPlugin.remote("slugs", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ owner: bool() }),
	/** The slugs added here, for owners; none for anyone else. */
	state: { typed: arr(TypedSlug) },
	methods: {
		/** Those of `providers` the caller may add a slug to. */
		takers: method(obj({ providers: arr(ProviderId) }), arr(ProviderId)),
		/** Adds `slug` to `provider`, its limits and abilities those of the listed model `base`. */
		add: method(obj({ ...OneSlug, base: opt(Slug) })),
		/** Removes a slug added here. */
		remove: method(obj(OneSlug)),
	},
});

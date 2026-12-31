// Slugs as text: which search looks like one, and what it could name at each provider. Shared by the page and the server.

export const SLUG_MAX = 200;

/** Printable ASCII without spaces, which every provider's ids are. */
export const SLUG_PATTERN = /^[!-~]+$/;

export function isSlug(text: string): boolean {
	return text.length > 0 && text.length <= SLUG_MAX && SLUG_PATTERN.test(text);
}

/** `slug` parted at its last `:` ("x/y:free" → "x/y" and ":free"); undefined without a suffix. */
export function suffixed(slug: string): { readonly base: string; readonly suffix: string } | undefined {
	const at = slug.lastIndexOf(":");
	return at <= 0 || at === slug.length - 1 ? undefined : { base: slug.slice(0, at), suffix: slug.slice(at) };
}

/** A provider's listed models, as `slugOffers` reads them. */
export type SlugProvider<P extends string> = {
	readonly provider: P;
	readonly models: readonly { readonly model: string }[];
};

/** A slug to offer at a provider, with the listed model it is a variant of. */
export type SlugOffer<P extends string> = { readonly provider: P; readonly slug: string; readonly base?: string };

/**
 * The slugs `typed` could add. A variant of a listed model comes first, its id completed: "openai/gpt-oss-20b:nitro"
 * where "openrouter/openai/gpt-oss-20b" is listed offers "openrouter/openai/gpt-oss-20b:nitro". A provider without such
 * a model gets the text as typed. None when some provider lists exactly `typed`.
 */
export function slugOffers<P extends string>(typed: string, providers: readonly SlugProvider<P>[]): SlugOffer<P>[] {
	const slug = typed.trim();
	if (!isSlug(slug)) return [];
	const parts = suffixed(slug);
	const variants: SlugOffer<P>[] = [];
	const others: SlugOffer<P>[] = [];
	for (const { provider, models } of providers) {
		const ids = new Set(models.map(({ model }) => model));
		if (ids.has(slug)) return [];
		const bases =
			parts === undefined ? [] : [...ids].filter((id) => id === parts.base || id.endsWith(`/${parts.base}`));
		if (parts === undefined || bases.length === 0) {
			others.push({ provider, slug });
			continue;
		}
		// The whole id typed is one model; the others end the same by chance.
		for (const base of ids.has(parts.base) ? [parts.base] : bases) {
			const full = base + parts.suffix;
			if (!ids.has(full) && isSlug(full)) variants.push({ provider, slug: full, base });
		}
	}
	return [...variants, ...others];
}

/** Whether a search with matches is still worth an offer: "gpt" is a search, "gpt-5:free" and "openai/gpt" are slugs. */
export function meansSlug(typed: string): boolean {
	return /[/:]/.test(typed) || /\d.*[-.]|[-.].*\d/.test(typed);
}

/** The name of the variant `slug` of a model named `name`: "gpt-oss-20b · OR :nitro". */
export function variantName(slug: string, name: string | undefined): string {
	return name === undefined ? slug : `${name} ${suffixed(slug)?.suffix ?? slug}`;
}

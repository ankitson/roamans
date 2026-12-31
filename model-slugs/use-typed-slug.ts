// A typed slug in the picker: which ones to offer, and adding one until its provider lists it.

import type { ModelId, ProviderId, ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useState } from "react";
import { ModelSlugs } from "./contract.ts";
import { messages } from "./messages.ts";
import { meansSlug, type SlugOffer, slugOffers } from "./slugs.ts";

/** How long an added slug may take to be listed. */
const LISTED_MS = 20_000;
const PARAMS = {} as const;
const NOTHING = [] as const;

export type OfferedSlug = SlugOffer<ProviderId> & { readonly providerName: string };

/** `matches`: how many listed models the search found. `onListed` gets the added slug once it can be chosen. */
export function useTypedSlug(
	{ models, query, matches }: { models: readonly ProviderRows[]; query: string; matches: number },
	onListed: (provider: ProviderId, model: ModelId) => void,
) {
	const { t } = useMessages(messages);
	const hold = useHeld(ModelSlugs, PARAMS, NOTHING);
	const slugs = hold.kind === "ready" ? hold.held.plain : undefined;
	const asking = useAction();
	const adding = useAction();
	const [takers, setTakers] = useState<{ readonly of: string; readonly providers: readonly ProviderId[] }>();
	const [waiting, setWaiting] = useState<SlugOffer<ProviderId>>();
	const [late, setLate] = useState<string>();

	const possible = useMemo(
		() => (matches === 0 || meansSlug(query) ? slugOffers(query, models) : []),
		[models, query, matches],
	);
	const asked = models.map(({ provider }) => provider).join("\n");
	const ask = slugs !== undefined && possible.length > 0 && takers?.of !== asked;
	const { overlap } = asking;
	useEffect(() => {
		if (!ask) return;
		const providers = asked.split("\n") as ProviderId[];
		void overlap((ctx) => slugs.takers({ providers }, ctx)).then((result) => {
			if (result.kind === "done") setTakers({ of: asked, providers: result.value });
		});
	}, [ask, asked, slugs, overlap]);
	const offers = possible.flatMap((offer): OfferedSlug[] => {
		const row = models.find(({ provider }) => provider === offer.provider);
		return row && takers?.providers.includes(offer.provider) ? [{ ...offer, providerName: row.name }] : [];
	});

	const listed =
		waiting !== undefined &&
		models.some(
			({ provider, models: its }) =>
				provider === waiting.provider && its.some(({ model }) => model === waiting.slug),
		);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new `onListed` doesn't start the wait anew.
	useEffect(() => {
		if (waiting === undefined) return;
		if (listed) {
			setWaiting(undefined);
			onListed(waiting.provider, waiting.slug as ModelId);
			return;
		}
		const timer = setTimeout(() => {
			setWaiting(undefined);
			setLate(waiting.slug);
		}, LISTED_MS);
		return () => clearTimeout(timer);
	}, [waiting, listed]);

	return {
		offers,
		/** The slug being added, if one is. */
		adding: waiting?.slug,
		error: late === undefined ? adding.error : t("neverListed", late),
		add: async ({ provider, slug, base }: SlugOffer<ProviderId>) => {
			if (slugs === undefined || waiting !== undefined) return;
			setLate(undefined);
			setWaiting({ provider, slug });
			const args = { provider, slug: slug as ModelId, ...(base === undefined ? {} : { base: base as ModelId }) };
			const result = await adding.run((ctx) => slugs.add(args, ctx));
			if (result.kind !== "done") setWaiting(undefined);
		},
		/** Another model was picked meanwhile: the slug stays listed and isn't chosen. */
		cancel: () => setWaiting(undefined),
	};
}

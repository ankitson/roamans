// The picker's list: every model by provider, or those a search finds, the best first.

import type { ModelInfo, ProviderId, ProviderRows } from "@earendil-works/pi-roam/v1/providers";

/** A listed model; `key` is its provider's id and its slug, as two providers may have one slug. */
export type ListedModel = {
	readonly key: string;
	readonly provider: ProviderId;
	readonly providerName: string;
	readonly info: ModelInfo;
	/** What a search reads: the name, slug and provider's names as words. */
	readonly texts: readonly string[];
};

export type ModelGroup = {
	readonly provider: ProviderId;
	readonly name: string;
	readonly models: readonly ListedModel[];
};

/**
 * The providers with models (`rows` has the nearest last): the one in use first, then by the last pick of theirs
 * (`recent`, in ms), then the nearest.
 */
export function modelGroups(
	rows: readonly ProviderRows[],
	recent: Readonly<Record<string, number>>,
	current: ProviderId | undefined,
): readonly ModelGroup[] {
	const used = (provider: ProviderId) => (provider === current ? Number.MAX_VALUE : (recent[provider] ?? 0));
	return rows
		.filter(({ models }) => models.length > 0)
		.reverse()
		.sort((a, b) => used(b.provider) - used(a.provider))
		.map(({ provider, name, providerName, models }) => {
			const providerWords = wordsOf(`${name} ${providerName}`);
			const listed = models.map((info) => ({
				key: `${provider}\n${info.model}`,
				provider,
				providerName: name,
				info,
				texts: [wordsOf(info.name), wordsOf(info.model), providerWords],
			}));
			listed.sort((a, b) => a.info.name.localeCompare(b.info.name) || a.info.model.localeCompare(b.info.model));
			return { provider, name, models: listed };
		});
}

/**
 * The models with every word of `query` in one of their texts; undefined for an empty query. A slug typed whole comes
 * first, then matches at the starts of words, then inside them, then across them ("opus46" for "Opus 4.6").
 */
export function searchedModels(groups: readonly ModelGroup[], query: string): readonly ListedModel[] | undefined {
	const typed = query.trim();
	const words = typed
		.split(/[\s/]+/)
		.map(wordsOf)
		.filter((word) => word !== "");
	if (words.length === 0) return undefined;
	const found: { readonly model: ListedModel; readonly rank: number }[] = [];
	for (const { models } of groups) {
		for (const model of models) {
			let rank = model.info.model === typed ? -1000 : model.texts[0]!.startsWith(words.join(" ")) ? -1 : 0;
			for (const word of words) rank += Math.min(...model.texts.map((text) => rankOf(word, text)));
			if (rank < Number.POSITIVE_INFINITY) found.push({ model, rank });
		}
	}
	// Equal ones stay in the list's order.
	return found.sort((a, b) => a.rank - b.rank).map(({ model }) => model);
}

function rankOf(word: string, text: string): number {
	if (` ${text} `.includes(` ${word} `)) return 0;
	if (` ${text}`.includes(` ${word}`)) return 1;
	if (text.includes(word)) return 2;
	return text.replaceAll(" ", "").includes(word.replaceAll(" ", "")) ? 3 : Number.POSITIVE_INFINITY;
}

/** The letters and digits of `text` in lower case without accents, one space between runs of them. */
function wordsOf(text: string): string {
	const plain = text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
	return (plain.match(/[\p{L}\p{N}]+/gu) ?? []).join(" ");
}

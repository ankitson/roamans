// One search on SearXNG's JSON API.

import type { Found, SearchQuery } from "./contract.ts";

const TIMEOUT_MS = 12_000;

/** What is read of SearXNG's answer. */
type Answer = {
	readonly results?: readonly {
		readonly title?: string;
		readonly url?: string;
		readonly content?: string | null;
		readonly publishedDate?: string | null;
	}[];
};

export async function searchSearxng(
	base: string,
	asked: SearchQuery,
	signal: AbortSignal | undefined,
): Promise<Found[]> {
	const url = new URL(`${base}/search`);
	url.searchParams.set("q", queryOf(asked));
	url.searchParams.set("format", "json");
	if (asked.category === "news") url.searchParams.set("categories", "news");
	if (asked.recency !== undefined) url.searchParams.set("time_range", asked.recency);
	const timeout = AbortSignal.timeout(TIMEOUT_MS);
	const response = await fetch(url, { signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]) });
	if (response.status === 403)
		throw new Error('SearXNG refuses JSON: add "json" to search.formats in its settings.yml.');
	if (!response.ok) throw new Error(`SearXNG answered HTTP ${response.status}.`);
	const { results = [] } = (await response.json()) as Answer;
	return results.map(({ title, url, content, publishedDate }) => ({
		title: title ?? "",
		url: url ?? "",
		snippet: content ?? "",
		...(publishedDate ? { date: publishedDate.slice(0, 10) } : {}),
	}));
}

/** The query with its domains as the operators search engines know; what slips through them is filtered after. */
export function queryOf({ query, allowedDomains = [], blockedDomains = [] }: SearchQuery): string {
	const sites = allowedDomains.map((domain) => `site:${domain}`).join(" OR ");
	return [
		query,
		sites === "" ? "" : allowedDomains.length > 1 ? `(${sites})` : sites,
		...blockedDomains.map((d) => `-site:${d}`),
	]
		.filter((part) => part !== "")
		.join(" ");
}

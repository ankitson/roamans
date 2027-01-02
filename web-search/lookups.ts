// A search and a page's text: this server's own way first, Exa where that gives nothing.

import type { Found, PagePart, SearchAnswer, SearchQuery } from "./contract.ts";
import { readExa, searchExa } from "./exa.ts";
import { type Page, pageOf } from "./page-text.ts";
import { type GetOptions, getPublic, RefusedAddress, webUrl } from "./public-get.ts";
import { queryOf, searchSearxng } from "./searxng.ts";
import type { WebSettings } from "./settings.ts";
import { hintFor, readPost, videoOf } from "./sites.ts";

const RESULTS = 8;
const SNIPPET = 300;
/** As much of a page as one call answers. */
export const PART = 20_000;
/** A page with less text may be built by its scripts, or ask for proof of a browser: Exa is asked what it has. */
const THIN = 500;
/** Of a longer text the rest is never read. */
const LONGEST = 1_000_000;
const EXA_PAGE = 100_000;
const KEPT_MS = 15 * 60_000;
const KEPT_PAGES = 30;

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export async function searchWeb(
	asked: SearchQuery,
	{ searxng, exa }: WebSettings,
	signal: AbortSignal | undefined,
): Promise<SearchAnswer> {
	let why = "No SearXNG address is set.";
	if (searxng !== undefined) {
		try {
			const results = tidied(await searchSearxng(searxng, asked, signal), asked);
			if (results.length > 0 || !exa) return { by: "SearXNG", results };
		} catch (error) {
			signal?.throwIfAborted();
			why = reasonOf(error);
		}
	}
	if (!exa) throw new Error(why);
	try {
		return { by: "Exa", results: tidied(await searchExa(queryOf(asked), RESULTS, signal), asked) };
	} catch (error) {
		signal?.throwIfAborted();
		throw new Error(`${why} ${reasonOf(error)}`);
	}
}

/** The first results with a real address on an allowed domain, each once, with short snippets. */
export function tidied(results: readonly Found[], { allowedDomains = [], blockedDomains = [] }: SearchQuery): Found[] {
	const seen = new Set<string>();
	return results
		.filter(({ url }) => {
			const host = URL.parse(url)?.hostname ?? "";
			const on = (domain: string) => {
				const wanted = domain.replace(/^www\./, "");
				return host === wanted || host.endsWith(`.${wanted}`);
			};
			// Some engines give a link on their own site without its name, which parses as a host without a dot.
			if (!host.includes(".") || seen.has(url) || blockedDomains.some(on)) return false;
			if (allowedDomains.length > 0 && !allowedDomains.some(on)) return false;
			seen.add(url);
			return true;
		})
		.slice(0, RESULTS)
		.map(({ snippet, ...result }) => ({ ...result, snippet: cut(snippet.replace(/\s+/g, " ").trim()) }));
}

const cut = (text: string) => (text.length <= SNIPPET ? text : `${text.slice(0, SNIPPET).trimEnd()}…`);

type Read = Page & { readonly byExa?: "yes" };

/** Reads pages, and keeps the last ones a while: a long page is read in parts, and often by several agents. */
export class PageReader {
	readonly #kept = new Map<string, { readonly at: number; readonly page: Promise<Read> }>();
	readonly #options: Omit<GetOptions, "signal">;

	constructor(options: Omit<GetOptions, "signal"> = {}) {
		this.#options = options;
	}

	async part(address: string, offset: number, exa: boolean, signal: AbortSignal | undefined): Promise<PagePart> {
		const { url, title, text, byExa } = await this.#page(webUrl(address), exa, signal);
		const end = offset + PART;
		return {
			url,
			title,
			text: text.slice(offset, end),
			length: text.length,
			...(end < text.length ? { next: end } : {}),
			...(byExa === undefined ? {} : { byExa }),
		};
	}

	#page(address: URL, exa: boolean, signal: AbortSignal | undefined): Promise<Read> {
		const now = Date.now();
		for (const [key, { at }] of this.#kept)
			if (now - at > KEPT_MS || this.#kept.size >= KEPT_PAGES) this.#kept.delete(key);
		const known = this.#kept.get(address.href);
		if (known !== undefined) return known.page;
		const page = this.#read(address, exa, signal);
		this.#kept.set(address.href, { at: now, page });
		page.catch(() => this.#kept.delete(address.href));
		return page;
	}

	async #read(address: URL, exa: boolean, signal: AbortSignal | undefined): Promise<Read> {
		const post = await readPost(address, signal);
		if (post !== undefined) return post;
		const video = videoOf(address);
		// A video's page says nothing without its scripts.
		if (video !== undefined && exa) return { url: video, ...(await readExa(video, EXA_PAGE, signal)), byExa: "yes" };
		try {
			return await this.#readPage(address, exa, signal);
		} catch (error) {
			throw new Error(reasonOf(error) + hintFor(address));
		}
	}

	async #readPage(address: URL, exa: boolean, signal: AbortSignal | undefined): Promise<Read> {
		let own: Page | undefined;
		let why = `${address.href} has no text this server can read.`;
		try {
			const page = pageOf(await getPublic(address, { ...this.#options, signal }));
			own = page && { ...page, text: page.text.slice(0, LONGEST) };
			if (own !== undefined && own.text.length >= THIN) return own;
		} catch (error) {
			signal?.throwIfAborted();
			if (error instanceof RefusedAddress) throw error;
			why = reasonOf(error);
		}
		// A query may hold a secret: such an address is never told to anyone else.
		if (!exa || address.search !== "") {
			if (own !== undefined) return own;
			throw new Error(why);
		}
		try {
			const { title, text } = await readExa(address.href, EXA_PAGE, signal);
			if (text.length > (own?.text.length ?? 0)) return { url: address.href, title, text, byExa: "yes" };
		} catch (error) {
			signal?.throwIfAborted();
			if (own === undefined) throw new Error(`${why} ${reasonOf(error)}`);
		}
		if (own === undefined) throw new Error(why);
		return own;
	}
}

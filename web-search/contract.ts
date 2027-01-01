// The tools' switches, and what the server does for a session's agents. Data only.

import { arr, int, method, obj, oneOf, opt, Server, SessionId, type Static, str } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { webSearchPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/**
 * The tools by name: Claude Code's, whose models know them and whose conversations, imported here, go on calling them.
 */
export const WEB_TOOLS = ["WebSearch", "WebFetch"] as const;

/** Which of the web tools a place's agents have. */
export const WebToolsKind = webSearchPlugin.thing("tools", toolSwitches(WEB_TOOLS, "Web search"));

const Domains = arr(str({ min: 1, max: 253 }));

export const SearchQuery = obj({
	query: str({ min: 1, max: 1000 }),
	allowedDomains: opt(Domains),
	blockedDomains: opt(Domains),
	recency: opt(oneOf("day", "week", "month", "year")),
	category: opt(oneOf("general", "news")),
});
export type SearchQuery = Static<typeof SearchQuery>;

export const Found = obj({ title: str(), url: str(), snippet: str(), date: opt(str()) });
export type Found = Static<typeof Found>;

export const SearchAnswer = obj({ by: oneOf("SearXNG", "Exa"), results: arr(Found) });
export type SearchAnswer = Static<typeof SearchAnswer>;

/** A part of a page's text. */
export const PagePart = obj({
	/** After redirects. */
	url: str(),
	title: str(),
	text: str(),
	/** The whole text's length. */
	length: int({ min: 0 }),
	/** Where the next part starts; none: this was the last. */
	next: opt(int({ min: 0 })),
	/** Exa read it, as the server could not. */
	byExa: opt(oneOf("yes")),
});
export type PagePart = Static<typeof PagePart>;

/** Searches and reads pages on the server, for a session's worker alone. */
export const Web = webSearchPlugin.remote("web", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: {
		search: method(SearchQuery, SearchAnswer),
		read: method(obj({ url: str({ min: 1, max: 4000 }), offset: int({ min: 0 }) }), PagePart),
	},
});

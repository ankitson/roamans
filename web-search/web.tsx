// The page's side: the switches' settings, and the tools' lines in a transcript.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, PublicIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { type CardCall, type ToolCard, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { WEB_TOOLS, WebToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** An argument of a call, also of one imported from Claude Code. */
function argOf({ args }: CardCall, name: string): string {
	const value = args.kind === "object" ? (args.value as Record<string, unknown>)[name] : undefined;
	return typeof value === "string" ? value : "";
}

/** A page's address without what nobody reads. */
const shortUrl = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

const searchCard: ToolCard = {
	describe: (call) => {
		const query = argOf(call, "query");
		return { kind: "search", verb: messages.message("searched", query), object: query };
	},
	running: (call) => {
		const query = argOf(call, "query");
		return { kind: "search", verb: messages.message("searching", query), object: query };
	},
	summary: (count) => ({ message: messages.message("searchedCount", count), count }),
	input: () => null,
};

const fetchCard: ToolCard = {
	describe: (call) => {
		const page = shortUrl(argOf(call, "url"));
		return { kind: "read", verb: messages.message("read", page), object: page };
	},
	running: (call) => {
		const page = shortUrl(argOf(call, "url"));
		return { kind: "read", verb: messages.message("reading", page), object: page };
	},
	summary: (count) => ({ message: messages.message("readCount", count), count }),
	input: () => null,
	description: (call) => argOf(call, "url"),
};

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	switchesPage(self, WebToolsKind, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: PublicIcon,
		switches: WEB_TOOLS,
		note: messages.message("note"),
		hiddenLine: messages.message("hidden"),
		labels: {
			WebSearch: { label: messages.message("toolSearch") },
			WebFetch: { label: messages.message("toolFetch") },
		},
	});
	toolCard(self, "WebSearch", searchCard);
	toolCard(self, "WebFetch", fetchCard);
});

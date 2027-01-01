// The texts people read.

import { webSearchPlugin } from "./plugin.ts";

export const messages = webSearchPlugin.messages({
	en: {
		kindTitle: "Web search",
		note: "Agents search the web and read public pages. Your SearXNG searches; Exa is the backup.",
		hidden: "Disabled here: agents here and below can't search the web or read pages.",
		toolSearch: "Search the web",
		toolFetch: "Read web pages",
		searched: (query: string) => `Searched the web for ${query}`,
		searching: (query: string) => `Searching the web for ${query}`,
		searchedCount: (count: number) => (count === 1 ? "1 web search" : `${count} web searches`),
		read: (page: string) => `Read ${page}`,
		reading: (page: string) => `Reading ${page}`,
		readCount: (count: number) => (count === 1 ? "1 web page" : `${count} web pages`),
	},
});

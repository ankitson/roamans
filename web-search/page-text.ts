// A fetched page as text an agent reads: a web page's main content as Markdown, other text as it is. Adapted from
// pi-roam-web's `fetch/page.ts` (MIT, see README.md).

import { Defuddle, parseHTML, TurndownService } from "./libraries/page-libraries.js";
import type { Fetched } from "./public-get.ts";

export type Page = { readonly url: string; readonly title: string; readonly text: string };

const markdown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });
// Kept as HTML: Markdown tables lose what spans cells.
markdown.keep(["table"]);

/** `undefined`: nothing here turns it into text, such as a PDF. */
export function pageOf(fetched: Fetched): Page | undefined {
	const { url, type, body } = fetched;
	if (body.subarray(0, 5).toString("latin1") === "%PDF-") return undefined;
	if (type.includes("html")) {
		const { document } = parseHTML(decoded(fetched));
		// `parse`, not `parseAsync`: that one's extractors fetch on their own, past the address check.
		const { title, content } = new Defuddle(document, { url }).parse();
		return { url, title, text: markdown.turndown(content).trim() };
	}
	if (type === "" || /^text\/|json|xml|javascript|yaml/.test(type)) return { url, title: "", text: decoded(fetched) };
	return undefined;
}

function decoded({ type, body }: Fetched): string {
	const charset =
		/charset=["']?([\w-]+)/.exec(type)?.[1] ??
		/<meta[^>]+charset=["']?([\w-]+)/i.exec(body.subarray(0, 2048).toString("latin1"))?.[1];
	try {
		return new TextDecoder(charset ?? "utf-8").decode(body);
	} catch {
		return new TextDecoder().decode(body);
	}
}

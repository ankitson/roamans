// Exa's hosted MCP server, which takes requests without a key: the backup for a search or a page.

import type { Found } from "./contract.ts";

const ENDPOINT = "https://mcp.exa.ai/mcp";
const TIMEOUT_MS = 25_000;

export async function searchExa(query: string, count: number, signal: AbortSignal | undefined): Promise<Found[]> {
	return foundIn(await call("web_search_exa", { query, numResults: count }, signal));
}

/** A page's text as Exa has it. */
export async function readExa(url: string, maxCharacters: number, signal: AbortSignal | undefined) {
	const text = await call("web_fetch_exa", { urls: [url], maxCharacters }, signal);
	// A few lines about the page come before its text.
	const title = /^(?:# |Title: )(.*)$/m.exec(text)?.[1] ?? "";
	return { title, text: text.trim() };
}

/** Exa's results as it writes them: blocks of `Title:`, `URL:`, `Published:` and highlights. */
export function foundIn(text: string): Found[] {
	return text.split(/\n(?=Title: )/).flatMap((block) => {
		const field = (name: string) => new RegExp(`^${name}: (.*)$`, "m").exec(block)?.[1]?.trim() ?? "";
		const url = field("URL");
		if (url === "") return [];
		const date = /^\d{4}-\d{2}-\d{2}/.exec(field("Published"))?.[0];
		const snippet = block.split(/^(?:Highlights|Text):\s*$/m)[1] ?? /^Text: ([\s\S]*)/m.exec(block)?.[1] ?? "";
		return [
			{
				title: field("Title"),
				url,
				snippet: snippet.replace(/^-{3,}$/gm, ""),
				...(date === undefined ? {} : { date }),
			},
		];
	});
}

async function call(name: string, args: object, signal: AbortSignal | undefined): Promise<string> {
	const timeout = AbortSignal.timeout(TIMEOUT_MS);
	const response = await fetch(ENDPOINT, {
		method: "POST",
		headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
		signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
	});
	if (!response.ok) throw new Error(`Exa answered HTTP ${response.status}.`);
	const body = await response.text();
	const data = body.startsWith("{") ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? "{}");
	const { result, error } = JSON.parse(data) as {
		result?: { content?: readonly { text?: string }[]; isError?: boolean };
		error?: { message?: string };
	};
	const text = (result?.content ?? []).map((part) => part.text ?? "").join("\n");
	if (error !== undefined || result === undefined || result.isError === true)
		throw new Error(`Exa failed: ${(error?.message ?? text).slice(0, 300)}`);
	return text;
}

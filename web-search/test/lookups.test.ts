// A search and a page, with what answers them served here: SearXNG first, Exa as its backup, and never a private address.

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, it } from "node:test";
import { foundIn } from "../exa.ts";
import { PART, PageReader, searchWeb, tidied } from "../lookups.ts";
import { isPublicIp, webUrl } from "../public-get.ts";
import { queryOf } from "../searxng.ts";
import { videoOf } from "../sites.ts";

const EXA_TEXT = `Title: Runes
URL: https://svelte.dev/blog/runes
Published: 2026-12-17T10:00:00.000Z
Author: N/A
Highlights:
# Runes

Rethinking reactivity

---

Title: No date
URL: https://example.org/a
Published: N/A
Highlights:
Text`;

let site: Server;
let base: string;
let asked: string[];
let exaAnswers: string | undefined;
const realFetch = globalThis.fetch;

beforeEach(async () => {
	asked = [];
	exaAnswers = EXA_TEXT;
	site = createServer((request, response) => {
		const url = new URL(request.url ?? "/", "http://site");
		asked.push(url.pathname + url.search);
		const html = (body: string) => response.writeHead(200, { "content-type": "text/html" }).end(body);
		const long = "Runes tell the compiler how state changes. ";
		if (url.pathname === "/search") {
			const results = url.searchParams.get("q")?.includes("nothing")
				? []
				: [
						{
							title: "A",
							url: "https://docs.python.org/a",
							content: "x ".repeat(400),
							publishedDate: "2026-12-15T21:56:33",
						},
						{ title: "No address", url: "http:///url?q=x", content: "" },
						{ title: "B", url: "https://python.org.evil.example/b", content: "b" },
					];
			response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ results }));
		} else if (url.pathname === "/article")
			html(`<title>Runes</title><nav>Menu</nav><article><h1>Runes</h1><p>${long.repeat(900)}</p></article>`);
		else if (url.pathname === "/shell")
			html(`<title>App</title><div id="root"></div><script src="/app.js"></script>`);
		else if (url.pathname === "/moved") response.writeHead(302, { location: "/article" }).end();
		else if (url.pathname === "/inward") response.writeHead(302, { location: "file:///etc/passwd" }).end();
		else response.writeHead(403).end();
	});
	await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
	base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
	// Exa alone is answered here; the site above is really asked.
	globalThis.fetch = async (input, init) => {
		if (String(input).startsWith("https://api.fxtwitter.com/")) {
			asked.push(String(input));
			const author = { name: "jack", screen_name: "jack" };
			const tweet = {
				url: "https://x.com/jack/status/20",
				text: "just setting up",
				author,
				likes: 3,
				quote: { url: "https://x.com/a/status/1", text: "one\ntwo", author },
			};
			return Response.json(String(input).endsWith("/20") ? { tweet } : { message: "NOT_FOUND" });
		}
		if (String(input) !== "https://mcp.exa.ai/mcp") return realFetch(input, init);
		const { params } = JSON.parse(String(init?.body));
		asked.push(`exa ${params.name} ${JSON.stringify(params.arguments.urls ?? params.arguments.query)}`);
		if (exaAnswers === undefined) return new Response("", { status: 500 });
		const result = { content: [{ type: "text", text: exaAnswers }] };
		return new Response(`event: message\ndata: ${JSON.stringify({ result })}\n\n`);
	};
});
afterEach(() => {
	globalThis.fetch = realFetch;
	site.close();
});

describe("a search", () => {
	it("answers SearXNG's results with an address, short, and asks nobody else", async () => {
		const { by, results } = await searchWeb(
			{ query: "lru_cache", recency: "month" },
			{ searxng: base, exa: true },
			undefined,
		);
		assert.equal(by, "SearXNG");
		assert.deepEqual(
			results.map(({ title, date }) => [title, date]),
			[
				["A", "2026-12-15"],
				["B", undefined],
			],
		);
		assert.equal(results[0]?.snippet.length, 300);
		assert.deepEqual(asked, ["/search?q=lru_cache&format=json&time_range=month"]);
	});

	it("asks Exa where SearXNG is down or finds nothing, unless that is switched off", async () => {
		for (const [searxng, query] of [
			["http://127.0.0.1:9", "runes"],
			[base, "nothing"],
			[undefined, "runes"],
		] as const) {
			const { by, results } = await searchWeb({ query }, { searxng, exa: true }, undefined);
			assert.equal(by, "Exa");
			assert.equal(results[0]?.url, "https://svelte.dev/blog/runes");
		}
		assert.deepEqual(await searchWeb({ query: "nothing" }, { searxng: base, exa: false }, undefined), {
			by: "SearXNG",
			results: [],
		});
		await assert.rejects(
			searchWeb({ query: "x" }, { searxng: undefined, exa: false }, undefined),
			/No SearXNG address/,
		);
		assert.equal(asked.filter((a) => a.startsWith("exa")).length, 3);
	});

	it("keeps to the domains asked for", () => {
		const of = (url: string) => ({ title: "", url, snippet: "" });
		const all = ["https://docs.python.org/a", "https://python.org/b", "https://python.org.evil.example/c"].map(of);
		assert.deepEqual(
			tidied(all, { query: "", allowedDomains: ["www.python.org"], blockedDomains: ["docs.python.org"] }).map(
				({ url }) => url,
			),
			["https://python.org/b"],
		);
		assert.equal(
			queryOf({ query: "q", allowedDomains: ["a.org", "b.org"], blockedDomains: ["c.org"] }),
			"q (site:a.org OR site:b.org) -site:c.org",
		);
	});

	it("reads Exa's results", () => {
		assert.deepEqual(
			foundIn(EXA_TEXT).map(({ title, date, snippet }) => [title, date, snippet.replace(/\s+/g, " ").trim()]),
			[
				["Runes", "2026-12-17", "# Runes Rethinking reactivity"],
				["No date", undefined, "Text"],
			],
		);
	});
});

describe("a page", () => {
	const reader = () => new PageReader({ allowPrivate: true });

	it("comes as Markdown, in parts, and is asked for once", async () => {
		const pages = reader();
		const first = await pages.part(`${base}/moved`, 0, true, undefined);
		assert.equal(first.title, "Runes");
		assert.equal(first.url, `${base}/article`);
		assert.equal(first.text.length, PART);
		assert.ok(!first.text.includes("Menu"));
		const second = await pages.part(`${base}/moved#part`, first.next ?? 0, true, undefined);
		assert.equal(second.next, undefined);
		assert.equal(first.text.length + second.text.length, first.length);
		assert.deepEqual(asked, ["/moved", "/article"]);
	});

	it("is asked of Exa when refused or empty here, but never with a query, which may hold a secret", async () => {
		assert.equal((await reader().part(`${base}/refused`, 0, true, undefined)).byExa, "yes");
		assert.equal((await reader().part(`${base}/shell`, 0, true, undefined)).byExa, "yes");
		await assert.rejects(reader().part(`${base}/refused?token=x`, 0, true, undefined), /answered HTTP 403/);
		await assert.rejects(reader().part(`${base}/refused`, 0, false, undefined), /answered HTTP 403/);
		exaAnswers = undefined;
		await assert.rejects(reader().part(`${base}/refused`, 0, true, undefined), /HTTP 403.*Exa answered HTTP 500/);
		assert.equal((await reader().part(`${base}/shell`, 0, true, undefined)).byExa, undefined);
	});

	it("is a post of X or a video through a service that has it", async () => {
		const pages = reader();
		const post = await pages.part("https://twitter.com/jack/status/20?s=46&t=secret", 0, true, undefined);
		assert.equal(post.title, "jack (@jack) on X");
		assert.match(post.text, /^3 likes\n\njust setting up\n\nQuotes jack .*:\n> one\n> two$/);
		await assert.rejects(pages.part("https://x.com/jack/status/21", 0, true, undefined), /NOT_FOUND/);
		await assert.rejects(pages.part("https://x.com/jack", 0, true, undefined), /only single posts/);
		assert.equal((await pages.part("https://youtu.be/dQw4w9WgXcQ?si=secret", 0, true, undefined)).byExa, "yes");
		assert.deepEqual(asked, [
			"https://api.fxtwitter.com/i/status/20",
			"https://api.fxtwitter.com/i/status/21",
			'exa web_fetch_exa ["https://www.youtube.com/watch?v=dQw4w9WgXcQ"]',
		]);
		assert.equal(videoOf(new URL("https://www.youtube.com/@someone")), undefined);
		assert.equal(
			videoOf(new URL("https://www.youtube.com/shorts/dQw4w9WgXcQ")),
			"https://www.youtube.com/watch?v=dQw4w9WgXcQ",
		);
	});

	it("is never a private one, and Exa isn't told of it", async () => {
		const pages = new PageReader();
		for (const address of [`${base}/article`, "http://localhost:1/", "http://[::1]/", "http://[::ffff:127.0.0.1]/"])
			await assert.rejects(pages.part(address, 0, true, undefined), /not a public address/, address);
		await assert.rejects(reader().part(`${base}/inward`, 0, true, undefined), /no plain http/);
		assert.deepEqual(asked, ["/inward"]);
		for (const ip of ["100.100.1.1", "10.0.0.1", "169.254.169.254", "fd7a:115c:a1e0::1", "::ffff:10.0.0.1"])
			assert.equal(isPublicIp(ip), false, ip);
		for (const ip of ["1.1.1.1", "2606:4700:4700::1111"]) assert.equal(isPublicIp(ip), true, ip);
		assert.throws(() => webUrl("https://me:secret@example.com/"), /no plain http/);
	});
});

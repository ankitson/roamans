// The tools in a real Pi Roam server and session worker with a scripted model: called by name, as conversations from
// Claude Code do, and gone once switched off.

import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

it("searches and refuses private pages, as the agent calls them", async (t) => {
	const site = createServer((_request, response) => {
		const results = [{ title: "lru_cache", url: "https://docs.python.org/3/", content: "maxsize=128" }];
		response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ results }));
	});
	await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
	t.after(() => site.close());
	const searxng = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
	const server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	t.after(() => server.close(context));
	await writeFile(join(server.dataDir, "ankit.web-search.json"), JSON.stringify({ searxng, exa: false }));
	await (await server.host.registry(ServerRuntime, context)).value.config.reconcile(context);
	const harness = await testHarness(server, { plugins: [ROOT] }, context);
	t.after(() => harness.close(context));
	harness.respond([
		fauxAssistantMessage(
			[
				fauxToolCall("WebSearch", { query: "lru_cache default", allowed_domains: ["python.org"] }),
				fauxToolCall("WebFetch", { url: searxng, prompt: "What is it?" }),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await harness.ask("Look it up.", context)).status, "done");
	const [search, page] = harness.results().map(({ text }) => text);
	assert.equal(search, "1. lru_cache\n   https://docs.python.org/3/\n   maxsize=128");
	assert.match(page ?? "", /not a public address/);
});

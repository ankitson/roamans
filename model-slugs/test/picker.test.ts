// The picker on the real page: its slugs, and an unlisted one typed and chosen. Runs with PI_ROAM_BROWSER_TESTS=1;
// PI_ROAM_SHOTS names a folder for its pictures.
import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, sessionOf } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BROWSER_SKIP, DESKTOP, ids, openPage, owner, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { gatewayOf, MODEL, modelsFile, writeModels } from "./pi-with-models.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SEARCH = "[data-providers-search]";
const TRIGGER = "[data-providers-model-trigger]";

it("shows slugs, and adds and chooses one that isn't listed", { skip: BROWSER_SKIP }, async () => {
	const page = await openPage(
		{ plugins: [ROOT], as: owner, viewport: DESKTOP, ownServer: "its models.json" },
		context,
	);
	const { browser, server } = page;
	const shot = async (name: string) => {
		if (process.env.PI_ROAM_SHOTS) await browser.screenshot(join(process.env.PI_ROAM_SHOTS, `slugs-${name}.png`));
	};
	const named = (name: string) =>
		browser.wait(`document.querySelector("${TRIGGER} [data-providers-name]")?.textContent === "${name}"`);
	try {
		await writeModels(server, JSON.stringify(modelsFile()));
		const { pi, gateway } = await gatewayOf(server);
		const session = await server.host.root(async (ctx) => {
			const input = {
				model: { provider: gateway, model: ids.model("openai/gpt-oss-120b"), thinking: "off" } as const,
			};
			const by = { kind: "person", person: page.as.person } as const;
			const things = await ctx.get(Things, {});
			return sessionOf(
				(await makeWorkspace(things, SessionWorkspace, { workspace: pi, name: "Chat", input, by }, ctx)).workspace,
			);
		}, context);
		await page.open(`/w/${pi}/${session}`);
		await browser.click(TRIGGER);
		await browser.wait(`document.querySelector("[data-model-slug]")?.textContent.includes("/")`);
		await browser.settled("[data-providers-models]");
		await shot("list");

		// A listed match stays what Enter picks, with an offer above it.
		await browser.type(SEARCH, "openrouter/openai");
		await browser.wait(`document.querySelector('[data-model-slugs-use="openrouter/openai"]') !== null`);
		await browser.wait(`document.querySelector("[data-providers-model][data-highlighted]") !== null`);
		await shot("matches");
		await browser.enter();
		await named(MODEL.name);

		await browser.click(TRIGGER);
		await browser.type(SEARCH, "openai/gpt-oss-20b:nitro");
		await browser.wait(`document.querySelector('[data-model-slugs-use="${MODEL.id}:nitro"]') !== null`);
		await shot("offer");
		await browser.enter();
		await named("gpt-oss-20b · OR :nitro");
		await browser.wait(`document.querySelector("[data-providers-models]") === null`);
		await shot("chosen");

		await browser.size(PHONE);
		await browser.click(TRIGGER);
		await browser.wait(`document.querySelectorAll("[data-providers-model]").length === 5`);
		await browser.settled("[data-providers-models]");
		await shot("phone");
		assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);

		await browser.size(DESKTOP);
		await page.open(`/w/${pi}/settings`);
		await browser.click('[data-model-slugs-typed="1"]');
		await browser.wait(`document.querySelector("[data-model-slugs-remove]") !== null`);
		await shot("settings");
		await browser.click("[data-model-slugs-remove]");
		await browser.wait(`document.querySelector('[data-model-slugs-typed="0"]') !== null`);
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
	} finally {
		await page.close(context);
	}
});

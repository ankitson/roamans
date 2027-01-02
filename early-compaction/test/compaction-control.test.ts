// The composer's control and the defaults' setting on the real page: a real server and session worker, a stand-in model with a 1M window, and Chromium.
// Runs with PI_ROAM_BROWSER_TESTS=1; PI_ROAM_SHOTS names a folder for its pictures.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { CompatibleKind, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { makeWorkspace, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	DESKTOP,
	ids,
	type OpenedPage,
	openPage,
	owner,
	PHONE,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { type StandInModel, standInModel } from "./stand-in-model.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
/** About 30K tokens: more than a compaction keeps as it is, so the turns before it can be summarized. */
const LONG = "word ".repeat(24_000);

let model: StandInModel;
let page: OpenedPage;
let pi: WorkspaceId;
let session: SessionId;

beforeEach(async () => {
	model = await standInModel();
	if (BROWSER_SKIP) return;
	page = await openPage({ plugins: [ROOT], as: owner, viewport: DESKTOP, ownServer: "its models.json" }, context);
	const definition = { id: "vendor/million", contextWindow: 1_000_000, maxTokens: 128_000 };
	const provider = { baseUrl: model.baseUrl, api: "openai-completions", apiKey: "none", models: [definition] };
	await writeFile(join(page.server.dataDir, "models.json"), JSON.stringify({ providers: { gateway: provider } }));
	await (await page.server.host.registry(ServerRuntime, context)).value.config.reconcile(context);
	await page.server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		pi = await things.pi({}, ctx);
		const kept = await ctx.get(ThingsList, { workspace: pi, kind: CompatibleKind.name, from: "here" });
		const [row] = (await until(kept.list, (list) => list.rows.length > 0, within("the provider", ctx))).rows;
		const gateway = row!.thing as unknown as ProviderId;
		const input = { model: { provider: gateway, model: ids.model("vendor/million"), thinking: "off" } as const };
		const by = { kind: "person", person: page.as.person } as const;
		const made = await makeWorkspace(things, SessionWorkspace, { workspace: pi, name: "Long chat", input, by }, ctx);
		session = sessionOf(made.workspace);
	}, context);
});
afterEach(async () => {
	try {
		await page?.close(context);
	} finally {
		await model.close();
	}
});

it("shows a conversation's mode and changes it", { skip: BROWSER_SKIP }, async () => {
	const { browser } = page;
	model.answers.push({ text: "One.", tokens: 30_000 }, { text: "Two.", tokens: 180_000 });
	await send(`first ${LONG}`);
	await page.open(`/w/${pi}/${session}`);
	await shows("on");
	await browser.wait(`document.body.textContent.includes("30K")`);
	await browser.wait(`(() => {
		const box = (selector) => document.querySelector(selector)?.getBoundingClientRect();
		const [figures, place] = [box("[data-composer-figures]"), box("[data-compaction]")];
		return figures && place && place.left >= figures.right - 8 && Math.abs(place.y + place.height / 2 - figures.y - figures.height / 2) < 4;
	})()`);
	await shot("on");

	await choose("off");
	await shows("off");
	assert.deepEqual(await stored(), { enabled: false });
	await shot("off");
	await page.open(`/w/${pi}/${session}`);
	await shows("off");

	// Past the limit it stays off until it is switched on: then the next turn compacts.
	await send(`second ${LONG}`);
	await browser.wait(`document.body.textContent.includes("180K")`);
	model.answers.push({ text: "Off.", tokens: 210_000 });
	await send("past the limit");
	await browser.wait(`document.body.textContent.includes("210K")`);
	model.answers.push({ text: "Still off.", tokens: 211_000 });
	await send("above the limit");
	await browser.wait(`document.body.textContent.includes("211K")`);
	await shows("off");
	assert.deepEqual(kinds(), ["agent", "agent", "agent", "agent"]);
	await choose("inherit");
	await shows("due");
	assert.deepEqual(await stored(), { enabled: true });
	await shot("due");
	await browser.colorScheme("dark");
	await shot("due-dark");
	await browser.size(PHONE);
	await shot("due-phone");

	model.answers.push({ text: "Three.", tokens: 181_000 });
	await send("third");
	while (!kinds().includes("summary")) await new Promise((resolve) => setTimeout(resolve, 50));
	assert.deepEqual(browser.errors, []);
	assert.deepEqual(page.server.errors, []);
});

it("hands a conversation off at its own limit, with its own instructions", { skip: BROWSER_SKIP }, async () => {
	const { browser } = page;
	model.answers.push({ text: "One.", tokens: 180_000 });
	await send("first");
	await page.open(`/w/${pi}/${session}`);
	await shows("due");
	await browser.click("[data-compaction] button");
	await shot("sheet-compact");
	await browser.click('[data-context-mode="handoff"]');
	// 180K is past where a compaction would start, and not yet at the handoff's 200K.
	await shows("on", "handoff");
	await browser.wait(`document.querySelector("[data-handoff-instructions]") !== null`);
	await shot("sheet-handoff");
	await typeIn("[data-compaction-limit-field]", "150K");
	await typeIn("[data-handoff-instructions]", "List the branches.");
	await shot("sheet-handoff-typed");
	await browser.click("[data-compaction-limit-save]");
	await browser.wait(`document.querySelector("[data-compaction-sheet]") === null`);
	await shows("due", "handoff");
	await shot("handoff-due");

	model.answers.push({ handoff: "THE NOTE", tokens: 181_000 }, { text: "Fresh.", tokens: 20_000 });
	await send("second");
	await browser.wait(`document.body.textContent.includes("Fresh.")`);
	await shows("on", "handoff");
	assert.match(model.requests[1]!.body, /handoff threshold of 150K.*List the branches\./);
	await browser.size(PHONE);
	await browser.click("[data-compaction] button");
	await browser.wait(`document.querySelector("[data-compaction-limit-field]")?.value === "150K"`);
	await shot("sheet-handoff-phone");
	await browser.click("[data-compaction-limit-default]");
	await browser.wait(`document.querySelector("[data-compaction-sheet]") === null`);
	assert.deepEqual(browser.errors, []);
	assert.deepEqual(page.server.errors, []);
});

it("sets this Pi's defaults in its Settings, and the control follows", { skip: BROWSER_SKIP }, async () => {
	const { browser } = page;
	model.answers.push({ text: "One.", tokens: 180_000 });
	await send("first");
	await page.open(`/w/${pi}/${session}`);
	await shows("due");

	await page.open(`/w/${pi}/settings`);
	await browser.click('[data-compaction-limit="200000"]');
	await browser.wait(`document.querySelector("[data-compaction-limit-field]")?.value === "200K"`);
	await shot("limit-sheet");
	await typeIn("[data-compaction-limit-field]", "50K");
	await browser.click("[data-compaction-limit-save]");
	await browser.wait(
		`document.querySelector("[data-compaction-limit-sheet]")?.textContent.includes("from 100K to 10M")`,
	);
	await typeIn("[data-compaction-limit-field]", "300k");
	await browser.click("[data-compaction-limit-save]");
	await browser.wait(`document.querySelector("[data-compaction-limit]")?.textContent.includes("300K")`);
	await browser.wait(`document.querySelector("[data-compaction-limit-sheet]") === null`);
	await shot("limit-row");
	await page.open(`/w/${pi}/${session}`);
	await shows("on");

	await page.open(`/w/${pi}/settings`);
	await browser.click('[data-compaction-limit="300000"]');
	await browser.click("[data-compaction-limit-default]");
	await browser.wait(`document.querySelector('[data-compaction-limit="200000"]') !== null`);

	await browser.click('[data-compaction-limit="200000"]');
	await browser.click('[data-context-mode="handoff"]');
	await browser.wait(`document.querySelector("[data-compaction-limit][data-compaction-mode=handoff]") !== null`);
	await shot("defaults-sheet-handoff");
	await page.open(`/w/${pi}/${session}`);
	await shows("on", "handoff");
	assert.deepEqual(browser.errors, []);
	assert.deepEqual(page.server.errors, []);
});

/** Types over what `field` has. */
async function typeIn(field: string, text: string): Promise<void> {
	await page.browser.click(field);
	await page.browser.evaluate(`document.querySelector(${JSON.stringify(field)}).select()`);
	await page.browser.call("Input.insertText", { text });
}

/** Picks `mode` in the conversation's sheet and closes it. */
async function choose(mode: string): Promise<void> {
	const { browser } = page;
	await browser.click("[data-compaction] button");
	await browser.click(`[data-context-mode="${mode}"]`);
	await browser.wait(`document.querySelector('[data-context-mode="${mode}"][data-current]') !== null`);
	await browser.back();
	await browser.wait(`document.querySelector("[data-compaction-sheet]") === null`);
}

const kinds = () => model.requests.map(({ kind }) => kind);

const shows = (state: string, mode = "compact") =>
	page.browser.wait(
		`document.querySelector("[data-compaction=${state}][data-compaction-mode=${mode}] button") !== null`,
	);

async function shot(name: string): Promise<void> {
	if (process.env.PI_ROAM_SHOTS)
		await page.browser.screenshot(join(process.env.PI_ROAM_SHOTS, `compaction-${name}.png`));
}

/** What the server stores for the conversation. */
function stored(): Promise<unknown> {
	return asOwner(async (ctx) => {
		const { agent, main } = await mainOf(ctx);
		const settings = await until(withTicks(agent, "read")!.settings, () => true, within("the settings", ctx));
		return settings.rows.find((row) => row.conversation === main)?.compaction;
	});
}

function send(text: string): Promise<unknown> {
	return asOwner(async (ctx) => {
		const { main } = await mainOf(ctx);
		const feed = withTicks(await ctx.get(AgentConversation, { session, conversation: main }), "send")!;
		return feed.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
	});
}

async function mainOf(ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return { agent, main };
}

async function asOwner<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	const client = await page.server.client(page.as, context);
	try {
		return await client.root(fn, context);
	} finally {
		await client.close?.(context);
	}
}

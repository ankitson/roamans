// The composer's control and the defaults' setting on the real page: a real server and session worker, a stand-in model
// with a 1M window, and Chromium.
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
	type OpenPageOptions,
	openPage,
	owner,
	type PagePerson,
	PHONE,
	person,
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
/** The machine's owner, whose chat it is, whoever the page is signed in as. */
let chatOwner: PagePerson;

beforeEach(async () => {
	model = await standInModel();
	if (!BROWSER_SKIP) await openChatPage(owner);
});

/** Opens the page for `as`, on a server with a session of the owner's on the 1M model. */
async function openChatPage(as: OpenPageOptions["as"]): Promise<void> {
	page = await openPage({ plugins: [ROOT], as, viewport: DESKTOP, ownServer: "its models.json" }, context);
	chatOwner = await owner(page.server, context);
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
		const by = { kind: "person", person: chatOwner.person } as const;
		const made = await makeWorkspace(things, SessionWorkspace, { workspace: pi, name: "Long chat", input, by }, ctx);
		session = sessionOf(made.workspace);
	}, context);
}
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
	await fits();
	assert.equal(await browser.evaluate(TOOLTIP_SHOWN), false);
	await shot("popover-compact");
	await browser.click('[data-context-mode="handoff"]');
	// 180K is past where a compaction would start, and not yet at the handoff's 200K.
	await shows("on", "handoff");
	await browser.wait(`document.querySelector("[data-handoff-instructions]") !== null`);
	await shot("popover-handoff");
	await typeIn("[data-compaction-limit-field]", "150K");
	await typeIn("[data-handoff-instructions]", "List the branches.");
	await fits();
	await shot("popover-handoff-typed");
	await browser.colorScheme("dark");
	await shot("popover-handoff-dark");
	await browser.colorScheme("light");
	await browser.click("[data-compaction-limit-save]");
	await closed();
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
	await fits();
	assert.ok(
		await browser.evaluate(`(() => {
		const popover = document.querySelector("[data-compaction-popover]");
		return popover.scrollHeight <= popover.clientHeight;
	})()`),
	);
	await shot("popover-handoff-phone");
	await browser.escape();
	await closed();

	// Too low for all of it: it scrolls in the room above the button, down to its last line.
	await browser.size({ ...PHONE, height: 480 });
	await browser.click("[data-compaction] button");
	await fits();
	assert.ok(
		await browser.evaluate(`(() => {
		const popover = document.querySelector("[data-compaction-popover]");
		popover.scrollTop = popover.scrollHeight;
		return popover.scrollTop > 0;
	})()`),
	);
	await shot("popover-short-phone");
	await browser.click("[data-compaction-limit-default]");
	await closed();
	assert.deepEqual(browser.errors, []);
	assert.deepEqual(page.server.errors, []);
});

it("closes on a press outside, and gives its button a tooltip only while closed", { skip: BROWSER_SKIP }, async () => {
	const { browser } = page;
	model.answers.push({ text: "One.", tokens: 180_000 });
	await send("first");
	await page.open(`/w/${pi}/${session}`);
	await shows("due");
	await hoverButton();
	await browser.wait(TOOLTIP_SHOWN);
	await shot("tooltip");
	await browser.click("[data-compaction] button");
	await fits();
	await browser.wait(`!${TOOLTIP_SHOWN}`);
	// The button closes it too.
	await browser.click("[data-compaction] button");
	await closed();
	await browser.click("[data-compaction] button");
	await fits();
	await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 640, y: 300 });
	for (const type of ["mousePressed", "mouseReleased"])
		await browser.call("Input.dispatchMouseEvent", { type, x: 640, y: 300, button: "left", clickCount: 1 });
	await closed();
	await hoverButton();
	await browser.wait(TOOLTIP_SHOWN);
	assert.deepEqual(browser.errors, []);
});

it("shows its state but opens nothing without Configure", { skip: BROWSER_SKIP }, async () => {
	await page.close(context);
	await openChatPage(async (server) => {
		const place = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		return person(server, { name: "Vera", in: [place], role: "participant" }, context);
	});
	const { browser } = page;
	model.answers.push({ text: "One.", tokens: 180_000 });
	await send("first");
	await page.open(`/w/${pi}/${session}`);
	await shows("due");
	await browser.wait(`document.querySelector("[data-compaction] button[aria-disabled=true]") !== null`);
	await hoverButton();
	await browser.wait(TOOLTIP_SHOWN);
	await browser.click("[data-compaction] button");
	// Long enough for a popover to open.
	await new Promise((resolve) => setTimeout(resolve, 500));
	await closed();
	assert.deepEqual(browser.errors, []);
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

/** Whether the page shows the tooltip of a due compaction: the button's own label is an attribute. */
const TOOLTIP_SHOWN = `document.body.innerText.includes("Auto-compaction is on: compacts on the next turn")`;

const closed = () => page.browser.wait(`document.querySelector("[data-compaction-popover]") === null`);

async function hoverButton(): Promise<void> {
	const { x, y, width, height } = await page.browser.box("[data-compaction] button");
	await page.browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + width / 2, y: y + height / 2 });
}

/** Waits until the popover stands still: whole inside the page, above its button, and no wider than its rows. */
async function fits(): Promise<void> {
	await page.browser.settled("[data-compaction-popover]");
	await page.browser.wait(`(() => {
		const popover = document.querySelector("[data-compaction-popover]");
		const box = popover.getBoundingClientRect();
		const button = document.querySelector("[data-compaction] button").getBoundingClientRect();
		return box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= button.top + 1 &&
			box.width <= 352 && popover.scrollWidth <= popover.clientWidth;
	})()`);
}

/** Picks `mode` in the conversation's popover and closes it. */
async function choose(mode: string): Promise<void> {
	const { browser } = page;
	await browser.click("[data-compaction] button");
	await browser.click(`[data-context-mode="${mode}"]`);
	await browser.wait(`document.querySelector('[data-context-mode="${mode}"][data-current]') !== null`);
	await browser.escape();
	await closed();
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
	const client = await page.server.client(chatOwner, context);
	try {
		return await client.root(fn, context);
	} finally {
		await client.close?.(context);
	}
}

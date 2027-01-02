// The button and the command on the real page, with a real session worker and a stand-in model, in Chromium: the fork
// opens as a tab of the app's own. Runs with PI_ROAM_BROWSER_TESTS=1; PI_ROAM_SHOTS names a folder for its pictures.
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { type As, answered, as, newSession, send } from "./session.ts";
import { type StandInModel, standInModel } from "./stand-in-model.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const FIELD = "[data-command-menu] input";

/** DevTools' bits of a key's modifiers. */
const CTRL = 2;
const SHIFT = 8;

let model: StandInModel;
let page: OpenedPage;
let me: As;
let session: SessionId;

before(async () => {
	if (BROWSER_SKIP) return;
	model = await standInModel();
	page = await openPage({ plugins: [ROOT], as: owner, viewport: DESKTOP, ownServer: "its models.json" }, context);
	me = as(page.server, page.as);
	const made = await newSession(page.server, model, page.as);
	session = made.session;
	model.answer = () => ({ text: "Noted." });
	await send(me, session, "the code is 4711");
	await answered(me, session, "Noted.");
	await page.open(`/w/${made.pi}/${session}`);
});
after(async () => {
	await page?.close(context);
	await model?.close();
});

it(
	"opens side chats beside the main one, from the button and from the command menu",
	{
		skip: BROWSER_SKIP,
	},
	async () => {
		const { browser } = page;
		// The button, with a question.
		await browser.click("[data-side-chat-open]");
		await browser.wait(`document.querySelector(${JSON.stringify(FIELD)}) !== null`);
		await shot("menu");
		model.answer = () => ({ text: "It is 4711." });
		await browser.type(FIELD, "which code?");
		await enter("Side chat: which code?");
		await browser.wait(`${panes()}.length === 1 && ${panes()}[0].textContent.includes("It is 4711.")`);
		await browser.wait(`document.body.textContent.includes("side-1")`);
		await shot("answered");

		// The button, without one: a tab that waits.
		await browser.click("[data-side-chat-open]");
		await browser.wait(`document.querySelector(${JSON.stringify(FIELD)}) !== null`);
		await enter("Open side chat");
		await browser.wait(`document.body.textContent.includes("side-2")`);
		assert.equal(model.requests.length, 2);

		// The command menu, from a typed question: one press asks it.
		await browser.click("[data-command-menu-button]");
		await browser.type(FIELD, "and by the way?");
		await browser.wait(`document.querySelectorAll("[data-command-menu] [role=option]").length === 2`);
		await shot("command");
		await browser.click("[data-command-menu] [role=option]:last-of-type");
		await browser.wait(
			`document.body.textContent.includes("side-3") && ${panes()}.at(-1).textContent.includes("It is 4711.")`,
		);
		await browser.wait(`document.querySelector("[data-command-menu]") === null`);
		assert.equal(model.requests.length, 3);
		assert.match(model.requests[2]!, /and by the way\?/);

		// Its keys, while the focus is in a composer's text.
		await browser.click("[data-composer-field] [contenteditable=true]");
		const keys = { key: "S", code: "KeyS", windowsVirtualKeyCode: 83, modifiers: CTRL + SHIFT };
		await browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...keys });
		await browser.wait(`document.querySelector("[data-command-menu]")?.textContent.includes("Open side chat")`);
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	},
);

const panes = () => `[...document.querySelectorAll("[data-subagents-pane]")]`;

/** Presses Enter once the menu highlights the choice that says `title`. */
async function enter(title: string): Promise<void> {
	await page.browser.wait(
		`document.getElementById(document.querySelector(${JSON.stringify(FIELD)})?.getAttribute("aria-activedescendant"))?.textContent.includes(${JSON.stringify(title)})`,
	);
	await page.browser.enter();
}

async function shot(name: string): Promise<void> {
	if (process.env.PI_ROAM_SHOTS)
		await page.browser.screenshot(join(process.env.PI_ROAM_SHOTS, `side-chat-${name}.png`));
}

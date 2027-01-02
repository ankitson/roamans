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
const PROMPT = "[data-composer-field] [data-message]";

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
	"opens side chats instantly from the button, via /btw & /side in the composer, and via ⌘K",
	{
		skip: BROWSER_SKIP,
	},
	async () => {
		const { browser } = page;

		// 1. Clicking the fork button opens an empty side chat immediately without showing the picker modal.
		await browser.click("[data-side-chat-open]");
		await browser.wait(
			`${panes()}.length === 1 && document.body.textContent.includes("side-1") && document.querySelector("[data-command-menu]") === null`,
		);
		assert.equal(model.requests.length, 1);

		// 2. Typing `/btw <prompt>` and pressing Enter forks with that message sent and clears the composer.
		model.answer = () => ({ text: "It is 4711." });
		await browser.type(PROMPT, "/btw which code?");
		await browser.wait(`!document.querySelector(${JSON.stringify(PROMPT)}).hasAttribute("data-popup-open")`);
		await browser.enter();
		await browser.wait(
			`document.body.textContent.includes("side-2") && ${panes()}.at(-1).textContent.includes("It is 4711.")`,
		);
		await browser.wait(`document.querySelector(${JSON.stringify(PROMPT)}).textContent.trim() === ""`);
		assert.equal(model.requests.length, 2);
		assert.match(model.requests[1]!, /which code\?/);
		await shot("answered");

		// 3. Picking `/btw` from the `/` menu and pressing Enter with no prompt opens an empty side chat.
		await browser.type(PROMPT, "/bt");
		await browser.wait(
			`document.querySelector(${JSON.stringify(PROMPT)}).hasAttribute("data-popup-open") && document.body.textContent.includes("Fork a side chat")`,
		);
		await browser.enter(); // Picks `/btw ` from the `/` list.
		await browser.wait(
			`!document.querySelector(${JSON.stringify(PROMPT)}).hasAttribute("data-popup-open") && document.querySelector(${JSON.stringify(PROMPT)}).textContent.includes("/btw")`,
		);
		await browser.enter(); // Submits empty `/btw ` -> forks without sending.
		await browser.wait(`document.body.textContent.includes("side-3")`);
		await browser.wait(`document.querySelector(${JSON.stringify(PROMPT)}).textContent.trim() === ""`);
		assert.equal(model.requests.length, 2);

		// 4. Typing `/side <prompt>` and clicking the Send button also forks with that message.
		await browser.type(PROMPT, "/side via send button");
		await browser.wait(`!document.querySelector(${JSON.stringify(PROMPT)}).hasAttribute("data-popup-open")`);
		await browser.click("[data-composer-send]");
		await browser.wait(
			`document.body.textContent.includes("side-4") && ${panes()}.at(-1).textContent.includes("It is 4711.")`,
		);
		assert.equal(model.requests.length, 3);
		assert.match(model.requests[2]!, /via send button/);

		// 5. The command menu, from a typed question: one press asks it.
		await browser.click("[data-command-menu-button]");
		await browser.type(FIELD, "and by the way?");
		await browser.wait(`document.querySelectorAll("[data-command-menu] [role=option]").length === 2`);
		await shot("command");
		await browser.click("[data-command-menu] [role=option]:last-of-type");
		await browser.wait(
			`document.body.textContent.includes("side-5") && ${panes()}.at(-1).textContent.includes("It is 4711.")`,
		);
		await browser.wait(`document.querySelector("[data-command-menu]") === null`);
		assert.equal(model.requests.length, 4);
		assert.match(model.requests[3]!, /and by the way\?/);

		// 6. Its keys, while the focus is in a composer's text.
		await browser.click("[data-composer-field] [contenteditable=true]");
		const keys = { key: "S", code: "KeyS", windowsVirtualKeyCode: 83, modifiers: CTRL + SHIFT };
		await browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...keys });
		await browser.wait(`document.querySelector("[data-command-menu]")?.textContent.includes("Open side chat")`);
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	},
);

const panes = () => `[...document.querySelectorAll("[data-subagents-pane]")]`;

async function shot(name: string): Promise<void> {
	if (process.env.PI_ROAM_SHOTS)
		await page.browser.screenshot(join(process.env.PI_ROAM_SHOTS, `side-chat-${name}.png`));
}

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import * as v1 from "@earendil-works/pi-roam/v1";
import * as server from "@earendil-works/pi-roam/v1/server";
import * as sessions from "@earendil-works/pi-roam/v1/sessions";
import * as testing from "@earendil-works/pi-roam/v1/testing";
import * as own from "../own.ts";
import { stage } from "./fixture.ts";

const ROOT = await stage();
const SHOTS = process.env.PI_ROAM_SHOTS;

describe("where tasks start, on the page", { skip: testing.BROWSER_SKIP }, () => {
	const context = v1.BACKGROUND_CONTEXT;
	let page: Awaited<ReturnType<typeof testing.openPage>>;
	let cto: v1.WorkspaceId;

	before(async () => {
		page = await testing.openPage(
			{ plugins: [ROOT, testing.TEST_MODEL_PROVIDER], as: testing.owner, viewport: testing.DESKTOP },
			context,
		);
		const pi = await page.server.host.root(async (ctx) => (await ctx.get(server.Things, {})).pi({}, ctx), context);
		const provider = await testing.testModelProvider(
			page.server,
			{ workspace: pi, by: page.as, script: ["On it.", "On it."] },
			context,
		);
		const make = (name: string) =>
			page.server.host.root(
				async (root) =>
					(
						await server.makeWorkspace(
							await root.get(server.Things, {}),
							sessions.SessionWorkspace,
							{
								workspace: pi,
								name,
								input: { model: { provider, model: testing.ids.model("faux-1"), thinking: "off" } },
								by: { kind: "person", person: page.as.person },
							},
							root,
						)
					).workspace,
				context,
			);
		cto = await make("CTO");
		await make("A session with quite a long name, longer than a card is wide");
	});
	after(async () => {
		await page?.close(context);
	});

	let picks = 0;
	const pick = async (trigger: string, label: string) => {
		const { browser } = page;
		picks += 1;
		const chosen = `[data-test-option="${picks}"]`;
		await browser.click(trigger);
		const option = `[...document.querySelectorAll('[role="option"]')].find((o) => o.checkVisibility() && o.textContent === ${JSON.stringify(label)})`;
		await browser.wait(`${option} !== undefined`);
		await browser.evaluate(`${option}.setAttribute("data-test-option", "${picks}")`);
		await browser.settled(chosen);
		if (SHOTS !== undefined) await browser.screenshot(`${SHOTS}/tasks-pick-${picks}.png`);
		await browser.click(chosen);
		await browser.wait(`[...document.querySelectorAll('[role="option"]')].every((o) => !o.checkVisibility())`);
	};

	it("picks the default, then a task's own session, and starts the task there", async () => {
		const { browser } = page;
		const client = await page.server.client(page.as, context);
		const onBoard = <T>(
			fn: (
				board: v1.Reference<typeof own.Board>,
				ctx: Parameters<Parameters<typeof client.root>[0]>[0],
			) => Promise<T>,
		) => client.root(async (ctx) => fn(await ctx.get(own.Board, {}), ctx), context);
		await onBoard(async (board, ctx) => {
			await board.add({ title: "Move the threads", attach: cto }, ctx);
			await board.add({ title: "Homepage" }, ctx);
		});
		await page.open(`/at/w/${cto}/-/~side/ankit.tasks.pane?app=pi.coding.app`);
		await browser.wait(`document.querySelector('[data-tasks="ready"]') !== null`);
		await browser.wait(`document.querySelectorAll('[data-tasks-card]').length === 2`);

		await browser.wait(`document.querySelector('[data-tasks-default-start]').textContent.includes("Creator")`);
		await browser.wait(
			`["Default: Creator (CTO)", "Default: Creator (New session)"].every((text) =>
				[...document.querySelectorAll('[data-tasks-start-in]')].some((e) => e.textContent.includes(text)))`,
		);
		if (SHOTS !== undefined) await browser.screenshot(`${SHOTS}/tasks-creator.png`);
		await pick("[data-tasks-default-start] button", "CTO");
		await browser.wait(
			`[...document.querySelectorAll('[data-tasks-start-in]')].every((e) => e.textContent.includes("Default: CTO"))`,
		);
		await pick('[aria-label="Where Homepage starts"]', "New session");
		await browser.wait(
			`document.querySelector('[aria-label="Where Homepage starts"]').textContent.includes("New session")`,
		);
		if (SHOTS !== undefined) await browser.screenshot(`${SHOTS}/tasks-chosen.png`);

		await browser.click('[aria-label="Start a session for Move the threads"]');
		await browser.wait(`document.querySelector('a[data-tasks-session]')?.textContent.includes("CTO") === true`);
		const cards = await onBoard((board, ctx) => board.list({}, ctx));
		assert.equal(cards[0]?.session, cto);
		assert.equal(cards[1]?.startIn, null);
		if (SHOTS !== undefined) await browser.screenshot(`${SHOTS}/tasks-started.png`);
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});

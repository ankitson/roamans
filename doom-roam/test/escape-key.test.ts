// Escape gives the mouse back and never reaches the game; `.` is the game's own Escape. Runs with PI_ROAM_BROWSER_TESTS=1:
// UZDoom itself with Freedoom, and Doom 3's page controls without its engine.
import assert from "node:assert/strict";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { build } from "esbuild";
import { DoomRoamLibrary, ENGINE_VERSIONS, PLAY_PATH } from "../contract.ts";
import { freedoomFile } from "../freedoom.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** Says in `heard` which keys got as far as an engine's listeners, on the window after all others. */
const HEAR = `for (const type of ["keydown", "keyup"]) addEventListener(type, ({ key }) => heard.push(type + " " + key));`;

async function open() {
	const page = await openPage({ plugins: [ROOT], as: owner, viewport: DESKTOP }, context);
	const { browser } = page;
	const key = async (name: string, code: string, keyCode: number) => {
		for (const type of ["keyDown", "keyUp"])
			await browser.call("Input.dispatchKeyEvent", { type, key: name, code, windowsVirtualKeyCode: keyCode });
	};
	/** Escape frees the mouse, once and again, unheard; `.` is heard as Escape. */
	const check = async () => {
		for (const type of ["mousePressed", "mouseReleased"])
			await browser.call("Input.dispatchMouseEvent", { type, x: 640, y: 450, button: "left", clickCount: 1 });
		await browser.wait("document.pointerLockElement !== null");
		await key("Escape", "Escape", 27);
		await browser.wait("document.pointerLockElement === null");
		await key("Escape", "Escape", 27);
		await new Promise((resolve) => setTimeout(resolve, 200));
		assert.deepEqual(await browser.evaluate("heard"), []);
		await key(".", "Period", 190);
		await browser.wait(`heard.includes("keyup Escape")`);
		assert.equal(await browser.evaluate(`heard.filter((key) => key === "keydown Escape").length`), 1);
	};
	return { page, browser, check };
}

it("keeps Escape from UZDoom", { skip: BROWSER_SKIP }, async () => {
	const games = await mkdtemp(join(tmpdir(), "doom-roam-games-"));
	// The engine starts with a whole game only. Freedoom is free, and stays for the next run.
	await copyFile(await freedoomFile("freedoom1.wad", join(tmpdir(), "doom-roam-test")), join(games, "freedoom1.wad"));
	const { page, browser, check } = await open();
	try {
		const client = await page.server.client(page.as, context);
		const { key, wads } = await client.root(
			async (ctx) => (await ctx.get(DoomRoamLibrary, {})).lookIn({ folders: [games] }, ctx),
			context,
		);
		const { name, tag } = wads[0]!;
		const address = `${PLAY_PATH}/${key}/uzdoom/${ENGINE_VERSIONS.uzdoom}/index.html?iwad=${name}&owned=${tag}`;
		// In a tab of its own: the app's frame is of another origin than the page around it.
		await browser.evaluate(`location.href = ${JSON.stringify(address)}`);
		await browser.wait(
			`document.querySelector("#piMenuBtn")?.checkVisibility() && document.querySelector("#canvas").width > 300`,
		);
		await browser.evaluate(`{
			window.heard = [];
			${HEAR}
		}`);
		await check();
	} finally {
		await page.close(context);
		await rm(games, { recursive: true });
	}
});

it("keeps Escape from Doom 3", { skip: BROWSER_SKIP }, async () => {
	const { outputFiles } = await build({
		stdin: {
			contents: `import "./piKeys"; export { installBrowserControls } from "./browserControls";`,
			resolveDir: join(ROOT, "doom3-page/src"),
		},
		bundle: true,
		write: false,
		format: "iife",
		globalName: "doom3",
		loader: { ".css": "empty" },
		define: { "import.meta.env.DEV": "false", "import.meta.env.BASE_URL": '"./"' },
	});
	const { page, browser, check } = await open();
	try {
		await page.open("/");
		await browser.evaluate(`{
			window.heard = [];
			const root = document.documentElement;
			Object.assign(root.dataset, { doom3InGame: "1", doom3InputReady: "1", doom3RelativeMouse: "1", doom3DomPointerLockReady: "1" });
			const canvas = document.createElement("canvas");
			canvas.tabIndex = 0;
			canvas.style = "position: fixed; inset: 0; width: 100%; height: 100%; z-index: 99999";
			document.body.append(canvas);
			${outputFiles[0]!.text}
			doom3.installBrowserControls(canvas);
			${HEAR}
			canvas.focus();
		}`);
		await check();
	} finally {
		await page.close(context);
	}
});

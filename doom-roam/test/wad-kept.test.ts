// A game's WAD is downloaded once, also where the browser's HTTP cache refuses it for its size (as a test's cache does).
// A real server and Chromium, and a stand-in for the WAD; runs with PI_ROAM_BROWSER_TESTS=1.
import assert from "node:assert/strict";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { DoomRoamLibrary, ENGINE_VERSIONS, PLAY_PATH } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** As big as The Ultimate Doom, with nothing in it but the name of its fourth episode's first level. */
function standInWad(): Buffer {
	const wad = Buffer.alloc(12_487_824);
	wad.write("IWAD", 0, "latin1");
	wad.writeUInt32LE(1, 4);
	wad.writeUInt32LE(12, 8);
	wad.write("E4M1", 20, "latin1");
	return wad;
}

it("downloads a game's WAD once, and anew when its file changed", { skip: BROWSER_SKIP }, async () => {
	const downloads: string[] = [];
	const count = (message: unknown) => {
		const { url = "" } = (message as { readonly request: IncomingMessage }).request;
		const tag = /\/owned\/([0-9a-f]+)$/.exec(url)?.[1];
		if (tag !== undefined) downloads.push(tag);
	};
	const games = await mkdtemp(join(tmpdir(), "doom-roam-games-"));
	const wad = join(games, "DOOM.WAD");
	await writeFile(wad, standInWad());
	const page = await openPage({ plugins: [ROOT], as: owner, viewport: DESKTOP }, context);
	subscribe("http.server.request.start", count);
	try {
		const client = await page.server.client(page.as, context);
		/** Opens the game in a frame of a new page, as the app does, until the engine has all its files. */
		const play = async () => {
			const { key, wads } = await client.root(
				async (ctx) => (await ctx.get(DoomRoamLibrary, {})).lookIn({ folders: [games] }, ctx),
				context,
			);
			const { name, tag, title } = wads[0]!;
			assert.equal(title, "The Ultimate Doom");
			const address = `${PLAY_PATH}/${key}/uzdoom/${ENGINE_VERSIONS.uzdoom}/index.html?iwad=${name}&owned=${tag}`;
			await page.open("/");
			await page.browser.evaluate(`{
				addEventListener("message", ({ data }) => { if (data?.type === "uzdoom:launched") window.launched = true; });
				const frame = document.createElement("iframe");
				frame.allow = "cross-origin-isolated";
				frame.src = ${JSON.stringify(address)};
				document.body.append(frame);
			}`);
			await page.browser.wait("window.launched");
			return tag;
		};
		const first = await play();
		assert.deepEqual(downloads, [first]);
		await play();
		assert.deepEqual(downloads, [first], "the second start downloads nothing");

		await utimes(wad, 1, 1);
		const changed = await play();
		assert.notEqual(changed, first);
		assert.deepEqual(downloads, [first, changed]);
	} finally {
		unsubscribe("http.server.request.start", count);
		await page.close(context);
		await rm(games, { recursive: true });
	}
});

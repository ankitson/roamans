// Runs with PI_ROAM_BROWSER_TESTS=1: the saves this browser keeps, in the zip the button downloads.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { BROWSER_SKIP, DESKTOP, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { DoomRoamApp } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** UZDoom's database as Emscripten's IDBFS makes it, with one save. */
const KEEP_A_SAVE = `new Promise((done, failed) => {
	const asked = indexedDB.open("/home/web_user/.config", 21);
	asked.onupgradeneeded = () => {
		const rows = asked.result.createObjectStore("FILE_DATA");
		rows.createIndex("timestamp", "timestamp", { unique: false });
		const saves = "/home/web_user/.config/uzdoom/savegames";
		rows.put({ timestamp: new Date(), mode: 16877 }, saves);
		rows.put({ timestamp: new Date(), mode: 33188, contents: new Uint8Array([80, 75, 7]) }, saves + "/doom.id.doom1.ultimate/save01.zds");
	};
	asked.onerror = () => failed(asked.error);
	asked.onsuccess = () => { asked.result.close(); done(true); };
})`;

it("downloads the saves as a zip", { skip: BROWSER_SKIP }, async () => {
	const page = await openPage({ plugins: [ROOT], as: owner, viewport: DESKTOP }, context);
	const { browser } = page;
	try {
		const pi = await page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const app = `/w/${pi}?app=${DoomRoamApp}`;
		await page.open(app);
		await browser.wait(`document.querySelector("[data-doom-roam=menu]") !== null`);
		assert.equal(await browser.evaluate(`document.querySelector("[data-doom-roam-saves]") === null`), true);
		await browser.evaluate(KEEP_A_SAVE);
		await page.open(app);
		await browser.wait(`document.querySelector("[data-doom-roam-saves] button") !== null`);
		await browser.evaluate(`{
			window.zips = [];
			const make = URL.createObjectURL;
			URL.createObjectURL = (blob) => { blob.arrayBuffer().then((bytes) => zips.push([...new Uint8Array(bytes)])); return make.call(URL, blob); };
			HTMLAnchorElement.prototype.click = function () { window.named = this.download; };
			document.querySelector("[data-doom-roam-saves] button").click();
		}`);
		await browser.wait("window.zips.length === 1");
		assert.equal(await browser.evaluate("window.named"), "uzdoom-saves.zip");
		const zip = Buffer.from((await browser.evaluate("window.zips[0]")) as number[]).toString("latin1");
		assert.ok(zip.startsWith("PK\u0003\u0004") && zip.includes("doom.id.doom1.ultimate/save01.zdsPK\u0007"));
	} finally {
		await page.close(context);
	}
});

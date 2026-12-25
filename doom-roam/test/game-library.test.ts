// The owner's games are found, and nothing else is offered.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { doom3Files, gameLibrary, isBelow, shownPath } from "../game-library.ts";

function folderWith(files: Readonly<Record<string, string>>): string {
	const folder = mkdtempSync(join(tmpdir(), "doom-roam-"));
	for (const [name, text] of Object.entries(files)) {
		mkdirSync(join(folder, name, ".."), { recursive: true });
		writeFileSync(join(folder, name), text);
	}
	return folder;
}

it("finds whole games, Doom 3 and a sound bank, in linked folders too", async () => {
	const bfg = folderWith({ "_common.resources": "x", "wads/DOOM2.WAD": "PWAD", "wads/NERVE.WAD": "PWAD" });
	const home = folderWith({
		"g/DOOM.WAD": "IWAD",
		"g/mods/add on.wad": "PWAD",
		"g/My game.wad": "IWAD",
		"g/a.sf2": "x",
	});
	symlinkSync(bfg, join(home, "g/doom3"));
	const found = await gameLibrary(["~/g", "~/none", "relative"], home);
	assert.deepEqual(
		found.wads.map(({ name, title }) => [name, title]),
		[
			["DOOM.WAD", "Doom"],
			["My_game.wad", "My game.wad"],
			["DOOM2.WAD", "Doom II"],
		],
	);
	assert.equal(found.doom3, join(home, "g/doom3"));
	assert.equal(found.soundfont?.at, join(home, "g/a.sf2"));
	assert.deepEqual(
		found.folders.map(({ found: there }) => there),
		[true, false, false],
	);
	assert.equal(shownPath(join(home, "g/DOOM.WAD"), home), "~/g/DOOM.WAD");
	assert.equal(shownPath("/elsewhere/x", home), "/elsewhere/x");
	assert.equal(isBelow("/a/b..c/d", "/a"), true);
	for (const outside of ["/a", "/ab/c", "/"]) assert.equal(isBelow(outside, "/a"), false, outside);
});

it("has the engine's shaders where Doom 3 looks for them", async () => {
	const shaders = await doom3Files(join(import.meta.dirname, "../engines/doom3-shaders"));
	assert.ok(shaders.has("base/renderprogs/gui.vertex"));
});

it("tells a Doom with the fourth episode, and where its saves go", async () => {
	const wad = (...lumps: string[]) => {
		const head = Buffer.from("PWAD\0\0\0\0\x0c\0\0\0", "latin1");
		head.writeUInt32LE(lumps.length, 4);
		return Buffer.concat([
			head,
			...lumps.map((lump) => Buffer.from(lump.padEnd(8, "\0").padStart(16, "\0"), "latin1")),
		]).toString("latin1");
	};
	const home = folderWith({
		"a/DOOM.WAD": wad("E1M1"),
		"b/DOOM.WAD": wad("E4M1"),
		"c/DOOM.WAD": wad("E4M1", "M_ACPT"),
	});
	const { wads } = await gameLibrary([home], home);
	assert.deepEqual(
		wads.map(({ title, ultimate }) => [title, ultimate]),
		[
			["Doom", undefined],
			["The Ultimate Doom", "doom.id.doom1.ultimate"],
			["The Ultimate Doom", "doom.id.doom1.bfg"],
		],
	);
});

it("lists one file once, and gives a changed one another tag", async () => {
	const home = folderWith({ "DOOM.WAD": "IWAD" });
	const [before] = (await gameLibrary([home, home], home)).wads;
	assert.equal((await gameLibrary([home, home], home)).wads.length, 1);
	writeFileSync(join(home, "DOOM.WAD"), "IWAD, another");
	const [after] = (await gameLibrary([home], home)).wads;
	assert.notEqual(before?.tag, after?.tag);
});

it("names Doom 3's files as the engine does, without the voices nobody plays", async () => {
	const folder = folderWith({
		"_sound_pc.resources": "x",
		"_sound_pc_en.resources": "x",
		"_sound_pc_fr.resources": "x",
		"maps/a.resources": "x",
		"maps/a.crc": "x",
	});
	assert.deepEqual([...(await doom3Files(folder)).keys()].sort(), [
		"base/_sound_pc.resources",
		"base/_sound_pc_en.resources",
		"base/maps/a.resources",
	]);
	assert.equal((await doom3Files(join(folder, "none"))).size, 0);
});

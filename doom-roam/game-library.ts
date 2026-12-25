// The games on this machine: the WADs UZDoom plays and a Doom 3: BFG Edition, looked for in the owner's folders. Only a
// file found here is ever served, by its tag or its listed name, so no path of a request reaches the disk.
import { createHash } from "node:crypto";
import { open, readdir, stat } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";

export type Wad = {
	/** Its name, made one the engine's page takes. */
	readonly name: string;
	readonly tag: string;
	readonly title: string;
	readonly at: string;
	readonly size: number;
	/** For a Doom with the fourth episode: the folder UZDoom keeps its saves in. */
	readonly ultimate: string | undefined;
};
export type SoundFont = { readonly tag: string; readonly at: string; readonly size: number };
export type GameLibrary = {
	readonly folders: readonly { readonly path: string; readonly found: boolean }[];
	readonly wads: readonly Wad[];
	readonly doom3: string | undefined;
	readonly soundfont: SoundFont | undefined;
};
export type GameFile = { readonly path: string; readonly at: string; readonly size: number; readonly etag: string };

/** How deep below a folder, and among how many files: a home folder given by mistake is not read whole. */
const DEPTH = 3;
const ENTRIES = 5000;

/** What marks the `base` folder of a Doom 3: BFG Edition. */
const DOOM3_MARK = "_common.resources";

const TITLES: Readonly<Record<string, string>> = {
	"chex.wad": "Chex Quest",
	"doom.wad": "Doom",
	"doom1.wad": "Doom (shareware)",
	"doom2.wad": "Doom II",
	"doomu.wad": "The Ultimate Doom",
	"hacx.wad": "Hacx",
	"heretic.wad": "Heretic",
	"hexen.wad": "Hexen",
	"plutonia.wad": "Final Doom: The Plutonia Experiment",
	"strife1.wad": "Strife",
	"tnt.wad": "Final Doom: TNT: Evilution",
};

/** The games in `folders` (`~` is `home`). */
export async function gameLibrary(folders: readonly string[], home: string): Promise<GameLibrary> {
	const wads: Wad[] = [];
	const seen = new Set<string>();
	let doom3: string | undefined;
	let soundfont: SoundFont | undefined;
	let left = ENTRIES;

	const look = async (folder: string, depth: number): Promise<void> => {
		const names = (await readdir(folder).catch(() => [])).sort();
		if (names.includes(DOOM3_MARK)) {
			doom3 ??= folder;
			// Its own copies of Doom and Doom II are all UZDoom can play of it.
			return look(join(folder, "wads"), DEPTH);
		}
		for (const name of names) {
			if (left-- <= 0) return;
			if (name.startsWith(".")) continue;
			const at = join(folder, name);
			// Follows a link: a game elsewhere may be linked into the folder.
			const found = await stat(at).catch(() => undefined);
			if (found?.isDirectory() && depth < DEPTH) await look(at, depth + 1);
			if (!found?.isFile()) continue;
			const id = `${found.dev}:${found.ino}`;
			if (seen.has(id)) continue;
			const file = { tag: tagOf(at, found.size, found.mtimeMs), at, size: found.size };
			if (/\.sf2$/i.test(name)) soundfont ??= file;
			const title = TITLES[name.toLowerCase()];
			if (!/\.(wad|ipk3)$/i.test(name)) continue;
			if (/\.wad$/i.test(name) && title === undefined && !(await isWholeGame(at))) continue;
			seen.add(id);
			const ultimate = /^doomu?\.wad$/i.test(name) ? await ultimateOf(at) : undefined;
			wads.push({
				...file,
				name: name.replace(/[^A-Za-z0-9_.-]/g, "_"),
				title: ultimate === undefined ? (title ?? name) : "The Ultimate Doom",
				ultimate,
			});
		}
	};

	const looked = [];
	for (const path of folders) {
		const at = folderAt(path, home);
		const found = at !== undefined && ((await stat(at).catch(() => undefined))?.isDirectory() ?? false);
		looked.push({ path, found });
		if (found) await look(at, 0);
	}
	return { folders: looked, wads, doom3, soundfont };
}

/** The folder `path` names; none for a relative one. */
function folderAt(path: string, home: string): string | undefined {
	if (path === "~" || path.startsWith("~/")) return join(home, path.slice(1));
	return isAbsolute(path) ? path : undefined;
}

/** Whether `at` is in `folder`, however deep. */
export function isBelow(at: string, folder: string): boolean {
	const below = relative(folder, at);
	return below !== "" && below.split(sep)[0] !== ".." && !isAbsolute(below);
}

/** `at` as people read it: below the home folder with `~`. */
export function shownPath(at: string, home: string): string {
	return isBelow(at, home) ? join("~", relative(home, at)) : at;
}

/**
 * Whether a WAD is a game of its own (`IWAD`), not an add-on to one. Not asked of a file with a game's name: the copies in
 * a Doom 3: BFG Edition call themselves add-ons.
 */
async function isWholeGame(at: string): Promise<boolean> {
	const file = await open(at).catch(() => undefined);
	if (file === undefined) return false;
	try {
		const { buffer } = await file.read(Buffer.alloc(4), 0, 4, 0);
		return buffer.toString("latin1") === "IWAD";
	} finally {
		await file.close();
	}
}

/** For a Doom WAD with the fourth episode, the folder of its saves: told apart as the engine does (its `iwadinfo.txt`). */
async function ultimateOf(at: string): Promise<string | undefined> {
	const file = await open(at);
	try {
		const head = (await file.read(Buffer.alloc(12), 0, 12, 0)).buffer;
		const directory = Buffer.alloc(Math.min(head.readUInt32LE(4), 20_000) * 16);
		await file.read(directory, 0, directory.length, head.readUInt32LE(8));
		const lumps = new Set<string>();
		for (let entry = 0; entry < directory.length; entry += 16)
			lumps.add(directory.toString("latin1", entry + 8, entry + 16).replace(/\0.*/s, ""));
		if (!lumps.has("E4M1")) return undefined;
		const edition = lumps.has("M_ACPT")
			? "bfg"
			: lumps.has("GAMECONF")
				? "kex"
				: lumps.has("DMENUPIC")
					? "unity"
					: "ultimate";
		return `doom.id.doom1.${edition}`;
	} finally {
		await file.close();
	}
}

function tagOf(at: string, size: number, mtimeMs: number): string {
	return createHash("sha256").update(`${at}\0${size}\0${mtimeMs}`).digest("hex").slice(0, 16);
}

/** Voices of the languages not played (660 MB; the engine starts in English), and check sums nothing reads. */
const LEFT_OUT = /^_sound_pc_(?!en\.)[a-z]+\.|\.crc$/;

/** The files below `folder`, named `base/…` as Doom 3 knows them; none when it isn't there. */
export async function doom3Files(folder: string): Promise<ReadonlyMap<string, GameFile>> {
	const files = new Map<string, GameFile>();
	for (const entry of await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => [])) {
		if (!entry.isFile() || LEFT_OUT.test(entry.name)) continue;
		const at = join(entry.parentPath, entry.name);
		const { size, mtimeMs } = await stat(at);
		const path = ["base", ...relative(folder, at).split(/[\\/]/)].join("/");
		files.set(path, { path, at, size, etag: `"${size.toString(16)}-${Math.floor(mtimeMs).toString(16)}"` });
	}
	return files;
}

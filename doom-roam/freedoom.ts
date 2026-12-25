// Freedoom, a free game for the engine: its two WADs, from its own release at the first play, checked and kept in the
// Pi's cache folder.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";

const RELEASE = {
	url: "https://github.com/freedoom/freedoom/releases/download/v0.13.0/freedoom-0.13.0.zip",
	sha256: "3f9b264f3e3ce503b4fb7f6bdcb1f419d93c7b546f4df3e874dd878db9688f59",
};

export const FREEDOOM = ["freedoom1.wad", "freedoom2.wad"] as const;
export type Freedoom = (typeof FREEDOOM)[number];

export function isFreedoom(name: string): name is Freedoom {
	return (FREEDOOM as readonly string[]).includes(name);
}

let fetching: Promise<void> | undefined;

/** Where WAD `name` is, below `cacheDir`: fetched first unless it is there. */
export async function freedoomFile(name: Freedoom, cacheDir: string): Promise<string> {
	const folder = join(cacheDir, "ankit.doom-roam", "freedoom-0.13.0");
	const at = join(folder, name);
	if (await stat(at).catch(() => undefined)) return at;
	fetching ??= fetchFreedoom(folder).finally(() => {
		fetching = undefined;
	});
	await fetching;
	return at;
}

async function fetchFreedoom(folder: string): Promise<void> {
	const answer = await fetch(RELEASE.url, { signal: AbortSignal.timeout(120_000) });
	if (!answer.ok) throw new Error(`Freedoom could not be downloaded: ${answer.status}`);
	const zip = Buffer.from(await answer.arrayBuffer());
	if (createHash("sha256").update(zip).digest("hex") !== RELEASE.sha256)
		throw new Error("Freedoom's download is damaged");
	await mkdir(folder, { recursive: true });
	for (const name of FREEDOOM) {
		// Whole at once: a server stopped midway leaves no half a game.
		const making = join(folder, `.${name}.${randomUUID()}`);
		await writeFile(making, fileInZip(zip, name));
		await rename(making, join(folder, name));
	}
}

/** The bytes of the file named `name`, in any folder of `zip`. */
export function fileInZip(zip: Buffer, name: string): Buffer {
	// The end record, behind a comment of at most 64 KB, says where the directory is.
	const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
	if (end < 0) throw new Error("Not a zip file");
	let at = zip.readUInt32LE(end + 16);
	for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
		const [nameLength, extra, comment] = [28, 30, 32].map((offset) => zip.readUInt16LE(at + offset)) as [
			number,
			number,
			number,
		];
		const path = zip.toString("utf8", at + 46, at + 46 + nameLength);
		if (path === name || path.endsWith(`/${name}`)) {
			const local = zip.readUInt32LE(at + 42);
			const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
			const packed = zip.subarray(start, start + zip.readUInt32LE(at + 20));
			return zip.readUInt16LE(at + 10) === 0 ? packed : inflateRawSync(packed);
		}
		at += 46 + nameLength + extra + comment;
	}
	throw new Error(`No ${name} in the zip file`);
}

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { promisify } from "node:util";
import { zipOf } from "../zip.ts";

const run = promisify(execFile);
const READ = `
import json, sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None
print(json.dumps([[i.filename, list(i.date_time), z.read(i).hex()] for i in z.infolist()]))
`;

it("makes an archive another program reads, checksums and all", async () => {
	const folder = await mkdtemp(join(tmpdir(), "doom-roam-zip-"));
	try {
		const contents = await readFile(new URL("../LICENSE", import.meta.url));
		const at = new Date(2026, 11, 31, 13, 45, 20);
		const files = [
			{ name: "saves/doom.id.doom1.ultimate/save01.zds", at, contents: new Uint8Array(contents) },
			{ name: "saves/doom.id.doom1.ultimate/é.zds", at, contents: new Uint8Array() },
		];
		const path = join(folder, "saves.zip");
		await writeFile(path, zipOf(files));
		const { stdout } = await run("python3", ["-c", READ, path], { maxBuffer: 1 << 24 });
		assert.deepEqual(
			JSON.parse(stdout),
			files.map(({ name, contents: bytes }) => [
				name,
				[2026, 12, 31, 13, 45, 20],
				Buffer.from(bytes).toString("hex"),
			]),
		);
	} finally {
		await rm(folder, { recursive: true });
	}
});

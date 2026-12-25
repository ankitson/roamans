// The page is served its own files and no other: nothing above `site/`, no hidden file.
import assert from "node:assert/strict";
import { it } from "node:test";
import { siteFile } from "../site-files.ts";

it("names files below the site only", () => {
	for (const good of ["index.html", "private/doom.wad", "fm_banks/GENMIDI.GS.wopl"])
		assert.equal(siteFile(good), good);
	for (const bad of ["", "/etc/passwd", "../server.ts", "private/../../x", "a//b", ".hidden", "a\\b", "x\0"]) {
		assert.equal(siteFile(bad), undefined, JSON.stringify(bad));
	}
});

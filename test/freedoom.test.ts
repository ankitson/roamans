// Freedoom's WADs come out of its zip file as they went in.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileInZip } from "../freedoom.ts";

/** A zip file of `f/a.wad` ("IWAD" and 40 dots, deflated) and `f/b.wad` ("IWAD", stored). */
const ZIP = Buffer.from(
	"UEsDBBQAAAAIAHgymV1iJ+KBCQAAACwAAAAHAAAAZi9hLndhZPMMd3TRIxIAAFBLAwQUAAAAAAB4MpldUwt4NgQAAAAEAAAABwAAAGYvYi53YWRJV0FEUEsBAhQDFAAAAAgAeDKZXWIn4oEJAAAALAAAAAcAAAAAAAAAAAAAAIABAAAAAGYvYS53YWRQSwECFAMUAAAAAAB4MpldUwt4NgQAAAAEAAAABwAAAAAAAAAAAAAAgAEuAAAAZi9iLndhZFBLBQYAAAAAAgACAGoAAABXAAAAAAA=",
	"base64",
);

it("reads a packed and a plain file of any folder", () => {
	assert.equal(fileInZip(ZIP, "a.wad").toString(), `IWAD${".".repeat(40)}`);
	assert.equal(fileInZip(ZIP, "b.wad").toString(), "IWAD");
	assert.throws(() => fileInZip(ZIP, "c.wad"));
	assert.throws(() => fileInZip(Buffer.from("no zip"), "a.wad"));
});

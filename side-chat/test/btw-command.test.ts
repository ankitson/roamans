// Unit tests for `/btw` and `/side` composer command parsing.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ComposerChip } from "@earendil-works/elanor-react";
import { parseBtwCommand } from "../btw-command.ts";

describe("parseBtwCommand", () => {
	it("parses bare /btw and /side with empty prompt", () => {
		assert.deepEqual(parseBtwCommand(["/btw"]), { prompt: "", raw: "/btw" });
		assert.deepEqual(parseBtwCommand(["/btw "]), { prompt: "", raw: "/btw " });
		assert.deepEqual(parseBtwCommand(["/btw   \n  "]), { prompt: "", raw: "/btw   \n  " });
		assert.deepEqual(parseBtwCommand(["/side"]), { prompt: "", raw: "/side" });
		assert.deepEqual(parseBtwCommand(["/side "]), { prompt: "", raw: "/side " });
	});

	it("parses /btw and /side with single-line and multi-line prompts", () => {
		assert.deepEqual(parseBtwCommand(["/btw what port is redis on?"]), {
			prompt: "what port is redis on?",
			raw: "/btw what port is redis on?",
		});
		assert.deepEqual(parseBtwCommand(["/btw  \nline one\nline two  "]), {
			prompt: "line one\nline two",
			raw: "/btw  \nline one\nline two  ",
		});
		assert.deepEqual(parseBtwCommand(["/side check logs"]), {
			prompt: "check logs",
			raw: "/side check logs",
		});
	});

	it("ignores non-commands, lookalike prefixes, and values with chips", () => {
		assert.equal(parseBtwCommand([]), undefined);
		assert.equal(parseBtwCommand(["hello /btw"]), undefined);
		assert.equal(parseBtwCommand(["/btwfoo"]), undefined);
		assert.equal(parseBtwCommand(["/sidecar"]), undefined);
		assert.equal(parseBtwCommand(["/compact"]), undefined);
		assert.equal(parseBtwCommand(["/btw ", { id: "c1" } as unknown as ComposerChip]), undefined);
	});
});

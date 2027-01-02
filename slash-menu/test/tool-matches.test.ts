// Which tools a query lists, and in which order.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { ToolRow } from "../contract.ts";
import { matchingTools } from "../tool-matches.ts";

const TOOLS: readonly ToolRow[] = [
	{ name: "pi__subagents__tools__spawn", kind: "script", about: "Starts a subagent." },
	{ name: "pi__terminals__tools__open", kind: "script", about: "Opens a terminal, or spawns a program in one." },
	{ name: "pi__subagents__tools", kind: "namespace", about: "Subagents: other agents of this session." },
	{ name: "pi__terminals__tools", kind: "namespace", about: "Terminals people watch." },
	{ name: "WebSearch", kind: "direct", about: "Searches the web." },
	{ name: "bash", kind: "direct", about: "Runs a command." },
];

const names = (query: string) => matchingTools(TOOLS, query).map(({ tool }) => tool.name);

it("lists the direct tools, then the namespaces, for a bare slash", () => {
	assert.deepEqual(names(""), ["bash", "WebSearch", "pi__subagents__tools", "pi__terminals__tools"]);
});

it("ranks a name's match above a description's", () => {
	assert.deepEqual(names("spawn"), ["pi__subagents__tools__spawn", "pi__terminals__tools__open"]);
	assert.deepEqual(names("sub"), ["pi__subagents__tools", "pi__subagents__tools__spawn"]);
	assert.deepEqual(names("command"), ["bash"]);
});

it("takes a name's letters in order only when they are close together", () => {
	assert.deepEqual(names("wbsrch"), ["WebSearch"]);
	assert.deepEqual(names("psts"), []);
	assert.deepEqual(names("nothing-like-it"), []);
});

it("reports 20 at most", () => {
	const many = Array.from({ length: 50 }, (_, at): ToolRow => ({ name: `tool_${at}`, kind: "direct", about: "" }));
	assert.equal(matchingTools(many, "tool").length, 20);
});

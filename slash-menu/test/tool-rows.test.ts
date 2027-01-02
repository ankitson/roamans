// What an agent's tools become in the list.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { Agent } from "@earendil-works/pi-roam/v1/worker";
import { firstSentence, toolRows } from "../tool-rows.ts";

const tool = (name: string, scope?: "main") =>
	({ name, description: `Does ${name}. And more.`, ...(scope && { scope }) }) as unknown as Agent["tools"][number];
const codemode = tool("codemode");
const read = tool("read");
const spawn = tool("agents__spawn");
const handoff = tool("agents__handoff", "main");
const loose = tool("loose");
const extensions = [
	{ name: "agents", namespace: { name: "agents", description: "Other agents.\nAsk them." }, tools: [spawn, handoff] },
	{ name: "loose", tools: [loose] },
] as unknown as Agent["extensions"];
const callable = [read, spawn, handoff, loose];

it("lists the offered tools, then the namespaces and tools of its scripts", () => {
	assert.deepEqual(toolRows({ tools: [codemode, read], callable, extensions }, true), [
		{ name: "codemode", kind: "direct", about: "Does codemode." },
		{ name: "read", kind: "direct", about: "Does read." },
		{ name: "agents", kind: "namespace", about: "Other agents." },
		{ name: "agents__spawn", kind: "script", about: "Does agents__spawn." },
		{ name: "agents__handoff", kind: "script", about: "Does agents__handoff." },
		{ name: "loose", kind: "script", about: "Does loose." },
	]);
});

it("leaves out what the agent can't call", () => {
	const named = (agent: Parameters<typeof toolRows>[0], main: boolean) =>
		toolRows(agent, main).map(({ name }) => name);
	assert.deepEqual(named({ tools: [read], callable, extensions }, true), ["read"], "no code mode, no scripts");
	const subagent = named({ tools: [codemode], callable: [spawn, handoff], extensions }, false);
	assert.deepEqual(subagent, ["codemode", "agents", "agents__spawn"], "a main conversation's tool in a subagent");
});

it("keeps one line of a description", () => {
	assert.equal(firstSentence("Reads a\n\tfile.ts now! Then stops."), "Reads a file.ts now!");
	assert.equal(firstSentence("no end"), "no end");
	assert.equal(firstSentence("x".repeat(500)).length, 160);
});

// What an agent's tools are to the `/` list. Runs on the session's worker.

import { type Agent, CODEMODE_TOOL_NAME, namespacesOf } from "@earendil-works/pi-roam/v1/worker";
import { mainOnlyTool } from "@earendil-works/pi-roam/v1/worker/harness";
import type { ToolRow } from "./contract.ts";

/** How much of a description a row keeps. */
const ABOUT_MAX = 160;

/**
 * The tools `agent` can use: those offered to the model, then, where it has code mode, the namespaces its scripts can
 * call tools in, then those tools. A subagent's (`topLevel` false) leave out the tools only a main conversation may call.
 */
export function toolRows(agent: Pick<Agent, "tools" | "callable" | "extensions">, topLevel: boolean): ToolRow[] {
	const usable = (tool: Agent["tools"][number]) => topLevel || !mainOnlyTool(tool);
	const direct = agent.tools
		.filter(usable)
		.map(({ name, description }): ToolRow => ({ name, kind: "direct", about: firstSentence(description) }));
	const offered = new Set(direct.map(({ name }) => name));
	if (!offered.has(CODEMODE_TOOL_NAME)) return direct;
	const namespaceOf = namespacesOf(agent.extensions);
	const namespaces = new Map<string, ToolRow>();
	const scripts: ToolRow[] = [];
	for (const tool of agent.callable) {
		if (offered.has(tool.name) || !usable(tool)) continue;
		scripts.push({ name: tool.name, kind: "script", about: firstSentence(tool.description) });
		const namespace = namespaceOf.get(tool.name);
		if (namespace === undefined || namespaces.has(namespace.name)) continue;
		const about = firstSentence(namespace.description);
		namespaces.set(namespace.name, { name: namespace.name, kind: "namespace", about });
	}
	return [...direct, ...namespaces.values(), ...scripts];
}

/** The first sentence of `text` on one line, cut at `ABOUT_MAX`. */
export function firstSentence(text: string): string {
	const line = text.replace(/\s+/g, " ").trim();
	const end = line.search(/[.!?]( |$)/);
	const sentence = end === -1 ? line : line.slice(0, end + 1);
	return sentence.length <= ABOUT_MAX ? sentence : `${sentence.slice(0, ABOUT_MAX - 1).trimEnd()}…`;
}

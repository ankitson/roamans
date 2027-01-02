// Which tools the `/` list shows for what is typed after the `/`, and in which order.

import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import type { ToolRow } from "./contract.ts";

/** A tool that matches, and how well (`rankLabel`'s scale, which the list sorts by). */
export type ToolMatch = { readonly tool: ToolRow; readonly score: number };

/** What a source reports at most. */
const MATCHES_MAX = 20;
/** The lowest score a name counts with: its letters in order count only close together. */
const NAME_MIN = 10;
/** The lowest score a description counts with: a part of it. A long text has most letters in some order. */
const ABOUT_MIN = 50;
/** What a description's match is worth less than the same match of a name. */
const ABOUT_LESS = 30;
/** Orders equal matches, and a bare `/`. */
const KIND_ORDER = { direct: 0.2, namespace: 0.1, script: 0 } as const;

/** The best of `tools` for `query`. A bare `/` lists no single tools of namespaces: there are hundreds. */
export function matchingTools(tools: readonly ToolRow[], query: string): readonly ToolMatch[] {
	const bare = query.trim() === "";
	const matches: ToolMatch[] = [];
	for (const tool of tools) {
		const score = bare ? (tool.kind === "script" ? 0 : 1) : scoreOf(tool, query);
		if (score > 0) matches.push({ tool, score: score + KIND_ORDER[tool.kind] });
	}
	return matches.sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name)).slice(0, MATCHES_MAX);
}

/** How well `tool` matches `query`: by its name, by the last part of it (`spawn` of `pi__subagents__tools__spawn`), by its description. */
function scoreOf({ name, about }: ToolRow, query: string): number {
	const named = Math.max(rankLabel(query, name), rankLabel(query, name.split("__").at(-1)!) - 5);
	const described = rankLabel(query, about);
	return Math.max(named >= NAME_MIN ? named : 0, described >= ABOUT_MIN ? described - ABOUT_LESS : 0);
}

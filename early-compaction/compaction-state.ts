// What the composer's control shows of a conversation's context, and what turning compaction on or off writes. The page
// can't load Durable, so this mirrors its `estimateContext` (pi-durable `harness/compaction.ts`).

import type { CompactionSettings } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { type ContextPlan, type ConversationModel, contextPlan, isDue } from "./context-plan.ts";
import type { ContextMode } from "./context-settings.ts";
import { CHARS_PER_TOKEN, EXCLUDED_STOPS, IMAGE_CHARS, measuredTokens } from "./context-size.ts";

export type { ConversationModel } from "./context-plan.ts";

/** Off; on; or on and due: the next request starts a compaction, or asks for a handoff. */
export type CompactionState = "off" | "on" | "due";

/** The state of a conversation with its `own` settings and its `limit`; with anything else unknown, never due. */
export function compactionState(
	own: CompactionSettings | null,
	model: ConversationModel | undefined,
	contextTokens: number | undefined,
	limit: number | undefined,
	mode: ContextMode = "compact",
): CompactionState {
	const plan = shownPlan(own, model, { mode, tokens: limit ?? Number.POSITIVE_INFINITY });
	if (plan.kind === "off") return "off";
	if (model === undefined || limit === undefined || contextTokens === undefined) return "on";
	return isDue(plan, contextTokens) ? "due" : "on";
}

/** The plan as the page knows it: an unknown model has no sizes, and the agent is taken to have the `handoff` tool. */
export function shownPlan(
	own: CompactionSettings | null,
	model: ConversationModel | undefined,
	settings: { readonly mode: ContextMode; readonly tokens: number },
): ContextPlan {
	return contextPlan(own, model ?? { key: "", contextWindow: 0 }, settings, true);
}

/** `own` with compaction switched on or off for every model, its other fields kept. */
export function withCompaction(own: CompactionSettings | null, enabled: boolean): CompactionSettings {
	if (own?.modelOverrides === undefined) return { ...own, enabled };
	const modelOverrides = Object.fromEntries(
		// A model's own `enabled` would win over the conversation's.
		Object.entries(own.modelOverrides).map(([key, { enabled: _, ...policy }]) => [key, policy]),
	);
	return { ...own, enabled, modelOverrides };
}

/**
 * The tokens of a conversation's context, from its newest `entries`: the last answer's usage and an estimate of what
 * came after it. `undefined` right after a compaction, until an answer measures the new context, and while no answer
 * is among the entries.
 */
export function contextTokensOf(entries: readonly EntryRecord[]): number | undefined {
	let after = 0;
	for (const entry of entries.toReversed()) {
		// A summary: the answers before it measured the context it replaced.
		if (entry.head !== undefined) return undefined;
		for (const message of (entry.model ?? []).toReversed()) {
			if (message.role === "assistant") {
				if (EXCLUDED_STOPS.has(message.stopReason)) continue;
				const measured = measuredTokens(message.usage);
				if (measured > 0) return measured + after;
			} else if (message.role !== "system") after += Math.ceil(charsOf(message.content) / CHARS_PER_TOKEN);
		}
	}
	return undefined;
}

/** A message's characters; what the feed left out of a block (`emptied`) counts as the size it says it had. */
function charsOf(content: string | readonly object[]): number {
	if (typeof content === "string") return content.length;
	let chars = 0;
	for (const block of content as readonly {
		type: string;
		text?: string;
		emptied?: { type: string; chars?: number };
	}[])
		chars +=
			block.type !== "text" || block.emptied?.type === "image"
				? IMAGE_CHARS
				: (block.emptied?.chars ?? block.text?.length ?? 0);
	return chars;
}

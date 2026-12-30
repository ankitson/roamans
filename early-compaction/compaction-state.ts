// What the composer's switch shows of a conversation's compaction, and what a press writes. The page can't load Durable,
// so this mirrors its rules (pi-durable `harness/compaction.ts`: `compactionPolicy`, `estimateContext`; `generation.ts`:
// `thresholdCompaction`), with this plugin's own limit in the place of the harness's model overrides.

import type { CompactionSettings } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { DURABLE_RESERVE_TOKENS, earlyReserveTokens } from "./compaction-limits.ts";

/** Durable's `backgroundTokens`: how far below the limit its background compaction starts. */
const DURABLE_BACKGROUND_TOKENS = 32_768;
/** pi-ai's estimate of what no answer has measured yet. */
const CHARS_PER_TOKEN = 3.5;
const IMAGE_CHARS = 4_800;
/** Answers Durable leaves out of the context. */
const EXCLUDED: ReadonlySet<string> = new Set(["aborted", "error", "deferred"]);

/** Off; on; or on and due: the next request starts a compaction. */
export type CompactionState = "off" | "on" | "due";

/** The conversation's model as Durable names it (`provider/modelId`) and its context window. */
export type ConversationModel = { readonly key: string; readonly contextWindow: number };

/** The state of a conversation with its `own` settings and this Pi's `limit`; with anything else unknown, never due. */
export function compactionState(
	own: CompactionSettings | null,
	model: ConversationModel | undefined,
	contextTokens: number | undefined,
	limit: number | undefined,
): CompactionState {
	const ownModel = model && own?.modelOverrides?.[model.key];
	if (!(ownModel?.enabled ?? own?.enabled ?? true)) return "off";
	if (model === undefined || model.contextWindow <= 0 || contextTokens === undefined || limit === undefined)
		return "on";
	const reserve =
		ownModel?.reserveTokens ??
		earlyReserveTokens(model.contextWindow, limit) ??
		own?.reserveTokens ??
		DURABLE_RESERVE_TOKENS;
	const background = ownModel?.backgroundTokens ?? own?.backgroundTokens ?? DURABLE_BACKGROUND_TOKENS;
	return contextTokens > model.contextWindow - reserve - background ? "due" : "on";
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
				if (EXCLUDED.has(message.stopReason)) continue;
				const { totalTokens, input, output, cacheRead, cacheWrite } = message.usage;
				const measured = totalTokens || input + output + cacheRead + cacheWrite;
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

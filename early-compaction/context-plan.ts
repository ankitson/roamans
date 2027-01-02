// The sizes at which a conversation's context is compacted or handed off, for the worker and the page alike. It follows
// Durable's rules (pi-durable `harness/compaction.ts`: `compactionPolicy`; `generation.ts`: `thresholdCompaction`) with
// this plugin's limit in the place of the harness's model overrides.

import type { CompactionSettings } from "@earendil-works/pi-roam/v1/sessions";
import { DURABLE_RESERVE_TOKENS, earlyReserveTokens } from "./compaction-limits.ts";
import type { ContextDefaults } from "./context-settings.ts";

/** Durable's `backgroundTokens`: how far below the limit its background compaction starts. */
export const DURABLE_BACKGROUND_TOKENS = 32_768;
/** How far below the safety net's compaction a handoff is asked for at the latest: room for the step in between. */
export const HANDOFF_MARGIN_TOKENS = 16_384;
/**
 * A handoff is never asked for below this: the system prompt, the tools and the note would fill the fresh context that
 * far again, and the agent would hand off over and over. Windows too small for it are compacted.
 */
export const MIN_HANDOFF_TOKENS = 50_000;

/** A model as Durable names it (`provider/modelId`) and its context window. */
export type ConversationModel = { readonly key: string; readonly contextWindow: number };

/** Above `background` tokens Durable starts a compaction; above `limit` the request waits for it. */
type CompactionSizes = { readonly background: number; readonly limit: number };

export type ContextPlan =
	/** The conversation's own settings turn compaction off, and the handoff with it. */
	| { readonly kind: "off" }
	| ({ readonly kind: "compact" } & CompactionSizes)
	/** From `handoffAt` tokens on, each request asks for a handoff; the sizes are the safety net's. */
	| ({ readonly kind: "handoff"; readonly handoffAt: number } & CompactionSizes);

/**
 * What happens to a conversation with its `own` compaction settings on `model`. A handoff needs an agent that
 * `offersHandoff` (has the `handoff` tool) and a window large enough; otherwise the conversation is compacted.
 */
export function contextPlan(
	own: CompactionSettings | null | undefined,
	model: ConversationModel,
	settings: Pick<ContextDefaults, "mode" | "tokens">,
	offersHandoff: boolean,
): ContextPlan {
	const ownModel = own?.modelOverrides?.[model.key];
	if (!(ownModel?.enabled ?? own?.enabled ?? true)) return { kind: "off" };
	const sizes = (early: number | undefined): CompactionSizes => {
		// Durable has no thresholds for a window it doesn't know.
		if (model.contextWindow <= 0) return { background: Number.POSITIVE_INFINITY, limit: Number.POSITIVE_INFINITY };
		const limit =
			model.contextWindow - (ownModel?.reserveTokens ?? early ?? own?.reserveTokens ?? DURABLE_RESERVE_TOKENS);
		const background = ownModel?.backgroundTokens ?? own?.backgroundTokens ?? DURABLE_BACKGROUND_TOKENS;
		return { background: limit - background, limit };
	};
	if (settings.mode === "handoff" && offersHandoff) {
		const safetyNet = sizes(undefined);
		const handoffAt = Math.min(settings.tokens, safetyNet.background - HANDOFF_MARGIN_TOKENS);
		if (handoffAt >= MIN_HANDOFF_TOKENS) return { kind: "handoff", handoffAt, ...safetyNet };
	}
	return { kind: "compact", ...sizes(earlyReserveTokens(model.contextWindow, settings.tokens)) };
}

/** Whether the next request of a context of `tokens` starts what the plan is for. */
export function isDue(plan: ContextPlan, tokens: number): boolean {
	if (plan.kind === "off") return false;
	return plan.kind === "handoff" ? tokens >= plan.handoffAt : tokens > plan.background;
}

/**
 * Whether a compaction Durable started for a context of `tokens` came too early for the conversation's `plan`. The
 * harness has one limit per model for all its conversations (`harnessLimit`), so another conversation's lower one
 * starts it, or one from before a change of mode.
 */
export function declinesCompaction(plan: ContextPlan, harnessLimit: number, tokens: number): boolean {
	if (plan.kind === "off" || tokens > plan.background) return false;
	return plan.kind === "handoff" || harnessLimit < plan.limit;
}

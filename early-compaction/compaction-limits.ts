// The compaction limits by model. Durable compacts at `contextWindow - reserveTokens` and has no setting for a limit in
// tokens, so each model gets the `reserveTokens` that puts its limit at COMPACT_AT_TOKENS.

import type { CompactionSettings } from "@earendil-works/pi-roam/v1/worker";

/** The size a context may reach: the next request then waits for a compaction. */
export const COMPACT_AT_TOKENS = 200_000;
/** Durable's own reserve. Its background compaction stays 32,768 tokens below the limit: from about 167K here. */
export const DURABLE_RESERVE_TOKENS = 16_384;

/** The `reserveTokens` this plugin gives a model with that context window; `undefined`: Durable's own limit is lower. */
export function earlyReserveTokens(contextWindow: number): number | undefined {
	const reserveTokens = Math.floor(contextWindow) - COMPACT_AT_TOKENS;
	return reserveTokens > DURABLE_RESERVE_TOKENS ? reserveTokens : undefined;
}

/** The limits learned so far, as the `modelOverrides` of Durable's compaction settings. */
export class CompactionLimits {
	/**
	 * By `provider/modelId`. One object for good, changed in place: Durable takes it before a request's prompt sections
	 * run and looks the model up after them, so a limit learned by a section counts for that same request.
	 */
	readonly modelOverrides: NonNullable<CompactionSettings["modelOverrides"]> &
		Record<string, { reserveTokens: number }> = {};
	/** The models learned, also those that keep Durable's own limit. */
	readonly #known = new Set<string>();

	/** Whether `model`'s window is known. */
	knows(model: string): boolean {
		return this.#known.has(model);
	}

	/** Sets the limit of `model` (`provider/modelId`) for its context window. */
	learn(model: string, contextWindow: number): void {
		this.#known.add(model);
		const reserveTokens = earlyReserveTokens(contextWindow);
		if (reserveTokens !== undefined) this.modelOverrides[model] = { reserveTokens };
		else delete this.modelOverrides[model];
	}
}

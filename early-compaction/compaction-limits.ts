// The compaction limits by model. Durable compacts at `contextWindow - reserveTokens` and has no setting for a limit in
// tokens, so each model gets the `reserveTokens` that puts its limit at this Pi's (`CompactionLimit`, `contract.ts`).

import type { CompactionSettings } from "@earendil-works/pi-roam/v1/worker";

/** The size a context may reach unless an owner sets another: the next request then waits for a compaction. */
export const COMPACT_AT_TOKENS = 200_000;
/**
 * The lowest limit an owner may set. A compacted context still has its system prompt, its summary and the newest 20K
 * tokens, and the background compaction starts 32,768 below the limit: much lower, and every turn would compact.
 */
export const MIN_LIMIT_TOKENS = 100_000;
export const MAX_LIMIT_TOKENS = 10_000_000;
/** Durable's own reserve. */
export const DURABLE_RESERVE_TOKENS = 16_384;

/** The `reserveTokens` that puts a window's limit at `limit`; `undefined`: Durable's own limit is lower. */
export function earlyReserveTokens(contextWindow: number, limit: number): number | undefined {
	const reserveTokens = Math.floor(contextWindow) - limit;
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
	/** The windows learned, also of the models that keep Durable's own limit. */
	readonly #windows = new Map<string, number>();
	#limit = COMPACT_AT_TOKENS;

	/** Whether `model`'s window is known. */
	knows(model: string): boolean {
		return this.#windows.has(model);
	}

	/** Sets the limit of `model` (`provider/modelId`) for its context window. */
	learn(model: string, contextWindow: number): void {
		this.#windows.set(model, contextWindow);
		const reserveTokens = earlyReserveTokens(contextWindow, this.#limit);
		if (reserveTokens !== undefined) this.modelOverrides[model] = { reserveTokens };
		else delete this.modelOverrides[model];
	}

	/** Puts every model's limit at `limit` tokens, those learned later too. */
	compactAt(limit: number): void {
		this.#limit = limit;
		for (const [model, contextWindow] of this.#windows) this.learn(model, contextWindow);
	}
}

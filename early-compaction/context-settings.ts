// What a conversation does once its context is long: this Pi's defaults, and what one conversation changes of them.

/** `compact`: Durable summarizes the older messages. `handoff`: the agent writes a note and goes on in a fresh context. */
export type ContextMode = "compact" | "handoff";

/** This Pi's defaults (`CompactionLimit`, `contract.ts`). */
export type ContextDefaults = {
	readonly tokens: number;
	readonly mode: ContextMode;
	/** What a handoff's note should hold; empty: nothing beyond the reminder's own words. */
	readonly handoffInstructions: string;
};

/** What a conversation has of its own (`ConversationHandoffs`, `contract.ts`); `null` and `inherit`: the default. */
export type ConversationOverrides = {
	readonly mode: "inherit" | ContextMode;
	readonly tokens: number | null;
	readonly handoffInstructions: string | null;
};

export const NO_OVERRIDES: ConversationOverrides = { mode: "inherit", tokens: null, handoffInstructions: null };

/** The settings a conversation with `own` overrides goes by. */
export function resolveSettings(
	defaults: ContextDefaults,
	own: ConversationOverrides | undefined = NO_OVERRIDES,
): ContextDefaults {
	return {
		tokens: own.tokens ?? defaults.tokens,
		mode: own.mode === "inherit" ? defaults.mode : own.mode,
		handoffInstructions: own.handoffInstructions ?? defaults.handoffInstructions,
	};
}

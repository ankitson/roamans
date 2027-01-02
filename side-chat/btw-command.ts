// Parses `/btw [prompt]` and `/side [prompt]` typed into the composer.

import type { ComposerChip, ComposerValue } from "@earendil-works/elanor-react";

const BTW_COMMAND = /^\/(?:btw|side)(?:[ \t\r\n]+([\s\S]*))?$/;

export type ParsedBtw = {
	/** Trimmed prompt to send in the new side chat; empty string opens one without sending. */
	readonly prompt: string;
	/** The raw text currently in the composer, used to clear (or restore on refusal). */
	readonly raw: string;
};

/**
 * If `value` is a plain-text `/btw` or `/side` command (with optional prompt), returns the trimmed prompt and raw text;
 * otherwise `undefined`. Values containing chips (mentions/uploads) return `undefined` so nothing is silently dropped.
 */
export function parseBtwCommand(value: ComposerValue<ComposerChip>): ParsedBtw | undefined {
	if (value.some((segment) => typeof segment !== "string")) return undefined;
	const raw = (value as readonly string[]).join("");
	const match = BTW_COMMAND.exec(raw);
	if (match === null) return undefined;
	return { prompt: (match[1] ?? "").trim(), raw };
}

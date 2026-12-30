// The limit as people read and type it: "200K", "1.5M".

import { MAX_LIMIT_TOKENS, MIN_LIMIT_TOKENS } from "./compaction-limits.ts";

const UNITS: Readonly<Record<string, number>> = { "": 1, k: 1_000, m: 1_000_000 };

/** `tokens` in the shortest form that is still exact. */
export function limitText(tokens: number): string {
	if (tokens >= 1_000_000 && tokens % 10_000 === 0) return `${tokens / 1_000_000}M`;
	return tokens % 100 === 0 ? `${tokens / 1_000}K` : String(tokens);
}

/** The tokens `text` says ("200K", "0.5m", "200,000"); `undefined` when it isn't a limit an owner may set. */
export function parseLimit(text: string): number | undefined {
	const [, number, unit] = /^(\d+(?:\.\d+)?)([km]?)$/.exec(text.toLowerCase().replace(/[\s,]/g, "")) ?? [];
	if (number === undefined || unit === undefined) return undefined;
	const tokens = Math.round(Number(number) * UNITS[unit]!);
	return tokens >= MIN_LIMIT_TOKENS && tokens <= MAX_LIMIT_TOKENS ? tokens : undefined;
}

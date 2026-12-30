// An invented thread with one of everything, and a folder to put threads in.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type ImportMessage, type ImportThread, THREAD_FORMAT } from "../format.ts";

const AT = Date.UTC(2026, 9, 5, 12);
/** One red pixel. */
export const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
const by = { provider: "vendor", model: "teapot-1" };

export const TEAPOT: readonly ImportMessage[] = [
	{
		role: "user",
		id: "u1",
		at: AT,
		text: "Why does the teapot drip?",
		images: [{ mimeType: "image/png", data: PIXEL }],
	},
	{
		role: "assistant",
		id: "a1",
		at: AT + 1_000,
		...by,
		parts: [
			{ type: "thinking", text: "The spout first." },
			{ type: "text", text: "I look at the spout." },
			{ type: "call", id: "bash:0", name: "bash", args: { command: "measure spout" } },
			{ type: "call", id: "odd|id/1", name: "tea__inspect lid", args: { lid: "left" } },
		],
	},
	{ role: "result", id: "r1", at: AT + 2_000, call: "bash:0", text: "4 mm", failed: true, exitCode: 3 },
	{
		role: "result",
		id: "r2",
		at: AT + 2_100,
		call: "odd|id/1",
		text: "lid fits",
		images: [{ mimeType: "image/png", data: PIXEL }],
	},
	{ role: "notice", id: "n1", at: AT + 2_500, title: "Stopped", text: "secret notice" },
	{ role: "user", id: "u2", at: AT + 3_000, text: "Another agent says hi", from: "Kettle" },
	{
		role: "assistant",
		id: "a2",
		at: AT + 4_000,
		...by,
		parts: [{ type: "call", id: "cut", name: "read", args: { path: "tea.md" } }],
	},
	{ role: "assistant", id: "a3", at: AT + 5_000, ...by, parts: [{ type: "text", text: "The spout is too short." }] },
];

export function thread(id: string, more: Partial<ImportThread> = {}): ImportThread {
	return {
		format: THREAD_FORMAT,
		source: { app: "t3", id },
		title: `Teapot ${id}`,
		createdAt: AT,
		state: "active",
		messages: TEAPOT,
		leftOut: {},
		...more,
	};
}

/** Turns of a person and an agent, each about `size` tokens an answer. */
export function longTalk(turns: number, size: number): ImportMessage[] {
	return Array.from({ length: turns }, (_, turn): ImportMessage[] => [
		{ role: "user", id: `u${turn}`, at: AT + turn * 10_000, text: `question ${turn}.` },
		{
			role: "assistant",
			id: `a${turn}`,
			at: AT + turn * 10_000 + 5_000,
			...by,
			parts: [{ type: "text", text: `answer ${turn}. ${"tea ".repeat(size)}` }],
		},
	]).flat();
}

export async function writeBundle(folder: string, threads: readonly ImportThread[]): Promise<void> {
	await mkdir(folder, { recursive: true });
	for (const [index, each] of threads.entries())
		await writeFile(join(folder, `${index}.json`), JSON.stringify(each), { mode: 0o600 });
}

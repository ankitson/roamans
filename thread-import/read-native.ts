// Readers for the session files coding agents keep themselves, one JSON value per line: Pi's (`~/.pi/agent/sessions`)
// and Claude Code's (`~/.claude/projects`). They give whole threads, and the T3 reader what T3 did not keep.

import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { callPart } from "./calls.ts";
import type { AssistantPart, ImportImage, ImportMessage, ResultMessage } from "./format.ts";

export type NativeSession = {
	readonly id: string;
	readonly folder: string;
	readonly title: string | undefined;
	readonly messages: readonly ImportMessage[];
	readonly leftOut: Readonly<Record<string, number>>;
};

// biome-ignore lint/suspicious/noExplicitAny: a foreign file's lines; every field is read as if it may be missing.
type Line = any;

/** The file's JSON lines; a line cut off by a crash is skipped. */
async function linesOf(path: string): Promise<Line[]> {
	const lines: Line[] = [];
	for await (const line of createInterface({ input: createReadStream(path), crlfDelay: Number.POSITIVE_INFINITY })) {
		try {
			const value = JSON.parse(line);
			if (typeof value === "object" && value !== null) lines.push(value);
		} catch {}
	}
	return lines;
}

const blocksOf = (content: unknown): Line[] =>
	typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];

const textOf = (blocks: readonly Line[]): string =>
	blocks.flatMap((block) => (block.type === "text" && typeof block.text === "string" ? [block.text] : [])).join("\n");

/** Images as Pi (`data`, `mimeType`) and Anthropic (`source`) keep them. */
function imagesOf(blocks: readonly Line[]): ImportImage[] {
	return blocks.flatMap((block) => {
		if (block.type !== "image") return [];
		const data = block.data ?? block.source?.data;
		const mimeType = block.mimeType ?? block.source?.media_type;
		return typeof data === "string" && typeof mimeType === "string" ? [{ data, mimeType }] : [];
	});
}

const withImages = (images: readonly ImportImage[]) => (images.length === 0 ? {} : { images });

const timeOf = (value: unknown): number => {
	const at = typeof value === "number" ? value : Date.parse(String(value));
	return Number.isFinite(at) ? at : 0;
};

/** Pi's file: a tree of entries; the thread is the path to the newest one. */
export async function readPiSession(path: string): Promise<NativeSession> {
	const lines = await linesOf(path);
	const header = lines.find(({ type }) => type === "session");
	const byId = new Map<string, Line>(lines.flatMap((line) => (line.type === "session" ? [] : [[line.id, line]])));
	const branch: Line[] = [];
	for (let at = lines.at(-1); at !== undefined && at.type !== "session"; at = byId.get(at.parentId)) branch.push(at);
	branch.reverse();
	const leftOut: Record<string, number> = {};
	const skip = (kind: string) => {
		leftOut[kind] = (leftOut[kind] ?? 0) + 1;
	};
	let title: string | undefined;
	const messages: ImportMessage[] = [];
	for (const line of branch) {
		const id = String(line.id);
		const at = timeOf(line.message?.timestamp ?? line.timestamp);
		if (line.type === "session_info") title = line.name ?? title;
		else if (line.type === "compaction") messages.push({ role: "summary", id, at, text: String(line.summary ?? "") });
		else if (line.type === "message") {
			const message = line.message ?? {};
			const blocks = blocksOf(message.content);
			if (message.role === "user")
				messages.push({ role: "user", id, at, text: textOf(blocks), ...withImages(imagesOf(blocks)) });
			else if (message.role === "assistant") {
				const parts = assistantParts(blocks);
				if (parts.length > 0)
					messages.push({
						role: "assistant",
						id,
						at,
						provider: String(message.provider ?? "pi"),
						model: String(message.model ?? "unknown"),
						parts,
					});
				if (message.stopReason === "error" && message.errorMessage !== undefined)
					messages.push({
						role: "notice",
						id: `${id}:error`,
						at,
						title: "Error",
						text: String(message.errorMessage),
					});
			} else if (message.role === "toolResult")
				messages.push({
					role: "result",
					id,
					at,
					call: String(message.toolCallId),
					text: textOf(blocks),
					...withImages(imagesOf(blocks)),
					...(message.isError === true ? { failed: true } : {}),
					...(typeof message.details?.diff === "string" ? { diff: message.details.diff } : {}),
				});
			else skip(`${message.role} message`);
		} else skip(String(line.type));
	}
	return {
		id: String(header?.id ?? path),
		folder: String(header?.cwd ?? ""),
		title,
		messages: paired(messages),
		leftOut,
	};
}

function assistantParts(blocks: readonly Line[]): AssistantPart[] {
	return blocks.flatMap((block): AssistantPart[] => {
		if (block.type === "text") return block.text?.trim() ? [{ type: "text", text: block.text }] : [];
		if (block.type === "thinking") return block.thinking?.trim() ? [{ type: "thinking", text: block.thinking }] : [];
		if (block.type === "toolCall") return [callPart(String(block.id), String(block.name), block.arguments)];
		if (block.type === "tool_use") return [callPart(String(block.id), String(block.name), block.input)];
		return [];
	});
}

/** Claude Code's file: an answer is several lines with one message id, its tools' results are user messages. */
export async function readClaudeSession(path: string): Promise<NativeSession> {
	const lines = await linesOf(path);
	const leftOut: Record<string, number> = {};
	const skip = (kind: string) => {
		leftOut[kind] = (leftOut[kind] ?? 0) + 1;
	};
	const seen = new Set<string>();
	const messages: ImportMessage[] = [];
	const answers = new Map<string, { parts: AssistantPart[] }>();
	let title: string | undefined;
	let id = path;
	let folder = "";
	for (const line of lines) {
		if (typeof line.sessionId === "string") id = line.sessionId;
		if (typeof line.cwd === "string" && folder === "") folder = line.cwd;
		if (line.type === "custom-title" || line.type === "ai-title") title = line.customTitle ?? line.aiTitle ?? title;
		if (line.type !== "user" && line.type !== "assistant") continue;
		if (line.isSidechain === true || line.isMeta === true) {
			skip(line.isMeta === true ? "meta message" : "sidechain message");
			continue;
		}
		const uuid = String(line.uuid);
		// A resumed session's file repeats lines.
		if (seen.has(uuid)) continue;
		seen.add(uuid);
		const at = timeOf(line.timestamp);
		const blocks = blocksOf(line.message?.content);
		if (line.type === "assistant") {
			const parts = assistantParts(blocks);
			if (parts.length === 0) continue;
			const answer = String(line.message?.id ?? uuid);
			const open = answers.get(answer);
			if (open !== undefined) {
				open.parts.push(...parts);
				continue;
			}
			const model = String(line.message?.model ?? "unknown");
			const message = { role: "assistant" as const, id: uuid, at, provider: "anthropic", model, parts };
			answers.set(answer, message);
			messages.push(message);
			continue;
		}
		const results = blocks.filter(({ type }) => type === "tool_result");
		for (const [index, result] of results.entries()) {
			const content = blocksOf(result.content);
			messages.push({
				role: "result",
				id: `${uuid}:${index}`,
				at,
				call: String(result.tool_use_id),
				text: textOf(content),
				...withImages(imagesOf(content)),
				...(result.is_error === true ? { failed: true } : {}),
			});
		}
		const said = blocks.filter(({ type }) => type === "text" || type === "image");
		if (said.length === 0) continue;
		const text = textOf(said);
		if (line.isCompactSummary === true) messages.push({ role: "summary", id: uuid, at, text });
		else messages.push({ role: "user", id: uuid, at, text, ...withImages(imagesOf(said)) });
	}
	return { id, folder, title, messages: paired(messages), leftOut };
}

/**
 * `messages` with each result right after its answer, once: a line merged into an earlier answer can bring a call whose
 * neighbours' results came first, and no provider takes a result apart from its call. A result without a call goes.
 * Some models count their calls anew every run (`read:0`): a result is the last open call's before it, and a repeated id
 * gets a number (`read:0#2`).
 */
export function paired(messages: readonly ImportMessage[]): ImportMessage[] {
	type Call = { readonly index: number; readonly id: string; result?: ResultMessage };
	const calls = new Map<string, Call[]>();
	const own = new Map<AssistantPart, Call>();
	for (const [index, message] of messages.entries()) {
		if (message.role !== "assistant") continue;
		for (const part of message.parts) {
			if (part.type !== "call") continue;
			const same = calls.get(part.id) ?? [];
			const call = { index, id: same.length === 0 ? part.id : `${part.id}#${same.length + 1}` };
			calls.set(part.id, [...same, call]);
			own.set(part, call);
		}
	}
	for (const [index, message] of messages.entries()) {
		if (message.role !== "result") continue;
		const open = (calls.get(message.call) ?? []).filter(({ result }) => result === undefined);
		const call = open.findLast((each) => each.index < index) ?? open[0];
		if (call !== undefined) call.result = { ...message, call: call.id };
	}
	return messages.flatMap((message): ImportMessage[] => {
		if (message.role === "result") return [];
		if (message.role !== "assistant") return [message];
		const results: ResultMessage[] = [];
		const parts = message.parts.map((part) => {
			const call = own.get(part);
			if (part.type !== "call" || call === undefined) return part;
			if (call.result !== undefined) results.push(call.result);
			return { ...part, id: call.id };
		});
		return [{ ...message, parts }, ...results];
	});
}

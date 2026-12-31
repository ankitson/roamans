// The reader for T3 Code (its orchestration v2 database, opened read only). T3 keeps every harness's threads in one
// shape, in order and with their times, but not all of each: edits lose their arguments, results their images and
// some of their length, and a thread T3 itself imported has only its texts. The agents' own session files still have
// that, so each T3 item is replaced by the native call it names, and what T3 lacks is put in by its time.

import { existsSync, readFileSync } from "node:fs";
import { glob } from "node:fs/promises";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { callPart } from "./calls.ts";
import {
	type AssistantMessage,
	type AssistantPart,
	type ImportImage,
	type ImportMessage,
	type ImportThread,
	type ResultMessage,
	THREAD_FORMAT,
} from "./format.ts";
import { type NativeSession, readClaudeSession, readPiSession } from "./read-native.ts";

// biome-ignore lint/suspicious/noExplicitAny: a foreign database's JSON; every field is read as if it may be missing.
type Row = any;

export type T3Source = {
	/** A copy of `statev2.sqlite`, made with sqlite's backup: never the file a running T3 has open. */
	readonly database: string;
	/** T3's `attachments` folder. */
	readonly attachments?: string;
	readonly piSessions?: readonly string[];
	readonly claudeSessions?: readonly string[];
};

export type T3Listed = { readonly id: string; readonly title: string; readonly project: string };

/** A native call with its result, and the model that made it. */
type NativeCall = {
	readonly part: Extract<AssistantPart, { type: "call" }>;
	readonly result: ResultMessage | undefined;
	readonly by: Pick<AssistantMessage, "provider" | "model" | "at">;
	readonly session: string;
};

/** One thing of the thread before the parts of an answer are put together. */
type Step =
	| { readonly kind: "message"; readonly at: number; readonly message: ImportMessage }
	| {
			readonly kind: "part";
			readonly at: number;
			readonly end: number;
			readonly id: string;
			readonly provider: string;
			readonly model: string;
			readonly part: AssistantPart;
			readonly result?: ResultMessage;
	  };

const T = "orchestration_v2_projection_";
const NO_PROJECT = "No project";
/** A call id that counts (`read:0`, `bash_12`): the same in many sessions, and in many runs of one. */
const COUNTED = /[:_-]\d{1,5}(#\d+)?$/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

const timeOf = (value: unknown): number => {
	const at = Date.parse(String(value));
	return Number.isFinite(at) ? at : 0;
};
const squeeze = (text: string) => text.replace(/\s+/g, "");
const json = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value, null, 2));

export class T3Reader {
	readonly #db: DatabaseSync;
	readonly #source: T3Source;
	/** Native session files by the id in their name. */
	readonly #files = new Map<string, { readonly path: string; readonly read: typeof readPiSession }>();
	readonly #native = new Map<string, Promise<NativeSession | undefined>>();

	private constructor(source: T3Source) {
		this.#source = source;
		this.#db = new DatabaseSync(source.database, { readOnly: true });
	}

	static async open(source: T3Source): Promise<T3Reader> {
		const reader = new T3Reader(source);
		for (const [folders, read] of [
			[source.piSessions, readPiSession],
			[source.claudeSessions, readClaudeSession],
		] as const)
			for (const folder of folders ?? [])
				for await (const file of glob("**/*.jsonl", { cwd: folder })) {
					const id = basename(file).match(UUID)?.at(-1);
					if (id !== undefined && !reader.#files.has(id))
						reader.#files.set(id, { path: join(folder, file), read });
				}
		return reader;
	}

	close(): void {
		this.#db.close();
	}

	#rows(sql: string, ...args: string[]): Row[] {
		return this.#db.prepare(sql).all(...args) as Row[];
	}

	/** Every thread not deleted in T3, oldest first. */
	threads(): T3Listed[] {
		return this.#rows(
			`select t.thread_id id, t.payload_json payload, p.title project from ${T}threads t
			 left join projection_projects p on p.project_id = json_extract(t.payload_json, '$.projectId')`,
		)
			.map((row) => ({ ...row, thread: JSON.parse(row.payload) }))
			.filter(({ thread }) => !thread.deletedAt)
			.sort((a, b) => timeOf(a.thread.createdAt) - timeOf(b.thread.createdAt))
			.map(({ id, thread, project }) => ({ id, title: String(thread.title ?? ""), project: project ?? NO_PROJECT }));
	}

	async read(id: string): Promise<ImportThread> {
		const [row] = this.#rows(`select payload_json payload from ${T}threads where thread_id = ?`, id);
		if (row === undefined) throw new Error(`no T3 thread ${id}`);
		const thread = JSON.parse(row.payload);
		const [project] = this.#rows(
			"select title, workspace_root folder from projection_projects where project_id = ?",
			String(thread.projectId),
		);
		const leftOut: Record<string, number> = {};
		const skip = (kind: string) => {
			leftOut[kind] = (leftOut[kind] ?? 0) + 1;
		};
		const items: Row[] = this.#rows(
			`select i.payload_json payload from orchestration_v2_turn_item_positions p
			 join ${T}turn_items i on i.turn_item_id = p.turn_item_id where p.thread_id = ? order by p.ordinal`,
			id,
		).map(({ payload }) => JSON.parse(payload));
		const steps = await this.#steps(id, items, skip);
		const folder = thread.worktreePath ?? project?.folder;
		return {
			format: THREAD_FORMAT,
			source: { app: "t3", id },
			title: String(thread.title ?? "").trim() || "Untitled",
			createdAt: timeOf(thread.createdAt),
			state: thread.archivedAt
				? "archived"
				: thread.settledOverride === "settled" || thread.settledAt
					? "settled"
					: "active",
			...(project === undefined || project.title === NO_PROJECT
				? {}
				: { project: { title: String(project.title), folder: String(project.folder) } }),
			...(typeof folder === "string" ? { folder } : {}),
			messages: answersOf(steps),
			leftOut,
		};
	}

	async #steps(id: string, items: readonly Row[], skip: (kind: string) => void): Promise<Step[]> {
		const models = this.#models(items);
		const sessions = await this.#sessions(id, items);
		const calls = callsOf(sessions.all);
		const used = new Set<string>();
		const own = items.filter((item) => item.threadId === id);
		const firstRun = Math.min(...own.flatMap((item) => (item.runId ? [timeOf(item.startedAt)] : [])));

		// History T3 imported has no run and no tools: the native session it came from has all of it.
		const copied = own.filter(
			(item) => !item.runId && (item.type === "user_message" || item.type === "assistant_message"),
		);
		const origin = sessions.own.find((session) => holds(session, copied));
		const before = origin?.messages.filter(({ at }) => at < firstRun) ?? [];
		const replaced = new Set(origin === undefined ? [] : copied);

		const steps: Step[] = [];
		for (const item of items) {
			if (replaced.has(item)) continue;
			// T3 keeps one row per call id, so another thread's `read:0` overwrote this one's. The own session has it still
			// (`missingOf` puts it back); without one it is lost.
			if (item.threadId !== id && COUNTED.test(String(item.nativeItemRef?.nativeId))) {
				skip("overwritten_by_other_thread");
				continue;
			}
			const native = nativeCall(item, calls, used);
			if (native !== undefined) {
				used.add(callKey(native.part, native.by.at));
				steps.push(callStep(item, native, native.by));
			} else steps.push(...this.#step(item, models(item), skip));
		}
		const missing = sessions.own.flatMap((session) =>
			missingOf(session, steps, used, session === origin ? 0 : firstRun).filter(
				(step) => session !== origin || step.at >= firstRun,
			),
		);
		return [...stepsOf(before), ...inserted(steps, missing)];
	}

	/** The model an item's run had. */
	#models(items: readonly Row[]) {
		const byRun = new Map<string, { provider: string; model: string }>();
		for (const thread of new Set(items.map((item) => String(item.threadId))))
			for (const { payload } of this.#rows(
				`select payload_json payload from ${T}runs where thread_id = ?`,
				thread,
			)) {
				const run = JSON.parse(payload);
				byRun.set(run.id, {
					provider: String(run.providerInstanceId ?? "t3"),
					model: String(run.modelSelection?.model ?? "unknown"),
				});
			}
		return (item: Row) => byRun.get(item.runId) ?? { provider: "t3", model: "unknown" };
	}

	/** The native sessions behind `items`: this thread's own ones, and with those a fork's inherited items need. */
	async #sessions(id: string, items: readonly Row[]) {
		const named = new Map<string, boolean>();
		for (const thread of new Set([id, ...items.map((item) => String(item.threadId))]))
			for (const { native } of this.#rows(
				`select json_extract(payload_json, '$.nativeThreadRef.nativeId') native from ${T}provider_threads where thread_id = ?`,
				thread,
			)) {
				const session = String(native ?? "")
					.match(UUID)
					?.at(-1);
				if (session !== undefined) named.set(session, thread === id || named.get(session) === true);
			}
		const all: NativeSession[] = [];
		const own: NativeSession[] = [];
		for (const [session, isOwn] of named) {
			const read = await this.#session(session);
			if (read === undefined) continue;
			all.push(read);
			if (isOwn) own.push(read);
		}
		return { all, own };
	}

	#session(id: string): Promise<NativeSession | undefined> {
		const known = this.#native.get(id);
		if (known !== undefined) return known;
		const file = this.#files.get(id);
		const read = file === undefined ? Promise.resolve(undefined) : file.read(file.path);
		this.#native.set(id, read);
		return read;
	}

	/** An item as T3 itself has it. */
	#step(item: Row, by: { provider: string; model: string }, skip: (kind: string) => void): Step[] {
		const at = timeOf(item.startedAt ?? item.completedAt ?? item.updatedAt);
		const id = String(item.id);
		const end = item.completedAt ? timeOf(item.completedAt) : at;
		const part = (value: AssistantPart): Step[] => [{ kind: "part", at, end, id, ...by, part: value }];
		const call = (name: string, args: unknown, result: Partial<ResultMessage> & { text: string }): Step[] => {
			const failed = item.status === "failed" || item.status === "interrupted" || item.status === "cancelled";
			const made = callPart(id, name, args);
			const answer: ResultMessage = {
				role: "result",
				id: `${id}:result`,
				at: end,
				call: id,
				...(failed ? { failed: true } : {}),
				...result,
				text: result.text || (item.status === "completed" ? "" : `(${item.status} in T3 Code)`),
			};
			return [{ kind: "part", at, end, id, ...by, part: made, result: answer }];
		};
		const notice = (title: string, text: unknown): Step[] => [
			{ kind: "message", at, message: { role: "notice", id, at, title, text: String(text ?? "") } },
		];
		switch (item.type) {
			case "user_message": {
				const { images, others } = this.#attachments(item, skip);
				const text = [String(item.text ?? ""), ...others].filter((line) => line !== "").join("\n\n");
				const from = item.createdBy === "agent" ? this.#sender(item) : undefined;
				const message = { role: "user" as const, id, at, text, ...(images.length === 0 ? {} : { images }) };
				return [{ kind: "message", at, message: from === undefined ? message : { ...message, from } }];
			}
			case "assistant_message":
				return String(item.text ?? "").trim() === "" ? [] : part({ type: "text", text: item.text });
			case "reasoning":
				return String(item.text ?? "").trim() === "" ? [] : part({ type: "thinking", text: item.text });
			case "command_execution":
				return call("bash", typeof item.input === "string" ? { command: item.input } : (item.input ?? {}), {
					text: String(item.output ?? ""),
					...(typeof item.exitCode === "number" && item.exitCode !== 0
						? { exitCode: item.exitCode, failed: true }
						: {}),
				});
			case "dynamic_tool": {
				const { text, images } = outputOf(item.output);
				return call(String(item.toolName ?? item.title ?? "tool"), item.input ?? {}, {
					text,
					...(images.length === 0 ? {} : { images }),
				});
			}
			case "file_change":
				return call(
					"edit",
					{ path: String(item.fileName ?? "") },
					{ text: "", diff: numbered(String(item.diffStr ?? "")) },
				);
			case "web_search": {
				const query = (item.patterns ?? []).join("\n");
				const found = (item.results ?? []).map((result: Row) =>
					`${result.title ?? ""}\n${result.url ?? ""}`.trim(),
				);
				return call("web_search", { query }, { text: found.join("\n\n") });
			}
			case "file_search":
				return call("file_search", { pattern: String(item.pattern ?? "") }, { text: outputOf(item.results).text });
			case "todo_list":
				return call("todo_list", { steps: item.steps ?? [] }, { text: "" });
			case "subagent":
				return call("subagent", { prompt: String(item.prompt ?? "") }, { text: String(item.result ?? "") });
			case "compaction":
				return notice("Context compacted", tokensOf(item));
			case "handoff":
				return notice(`Handed over to ${item.toModel ?? "another model"}`, item.summary);
			case "error":
				return notice("Error", item.failure?.message);
			case "notification":
				return notice(String(item.summary ?? "Notification"), item.detail);
			case "system_notice":
				return notice("Notice", item.message);
			case "run_interrupt_result":
				return notice("Stopped", item.message);
			case "user_input_request":
				return notice("Asked for input", json(item.questions));
			case "secret_request":
				return notice("Asked for a secret", `${item.label ?? ""} (${item.secretStatus ?? "unknown"})`);
			case "link_request":
				return notice("Asked for a link", item.reason);
			default:
				skip(String(item.type));
				return [];
		}
	}

	#sender(item: Row): string {
		const [row] = this.#rows(
			`select json_extract(payload_json, '$.title') title from ${T}threads where thread_id = ?`,
			String(item.senderThreadId ?? ""),
		);
		return String(row?.title ?? "Another agent");
	}

	#attachments(item: Row, skip: (kind: string) => void): { images: ImportImage[]; others: string[] } {
		const images: ImportImage[] = [];
		const others: string[] = [];
		for (const attachment of item.attachments ?? []) {
			const file = this.#attachmentFile(attachment);
			if (file !== undefined && attachment.type === "image")
				images.push({ mimeType: String(attachment.mimeType), data: readFileSync(file).toString("base64") });
			else {
				others.push(`[Attached in T3 Code: ${attachment.name ?? attachment.id}]`);
				skip("attachment");
			}
		}
		return { images, others };
	}

	/** T3 names an attachment's file by its id and an extension. */
	#attachmentFile(attachment: Row): string | undefined {
		const folder = this.#source.attachments;
		const id = String(attachment.id ?? "");
		if (folder === undefined || id === "" || basename(id) !== id) return undefined;
		const extensions = [
			"",
			".png",
			".jpg",
			".jpeg",
			".webp",
			".gif",
			`.${String(attachment.name ?? "")
				.split(".")
				.at(-1)}`,
		];
		return extensions.map((extension) => join(folder, `${id}${extension}`)).find((path) => existsSync(path));
	}
}

/** Whether `session` has nearly all the answers of `copied`: then it is where they were copied from. */
function holds(session: NativeSession, copied: readonly Row[]): boolean {
	const wanted = copied.filter((item) => item.type === "assistant_message").map((item) => squeeze(String(item.text)));
	if (wanted.length === 0) return false;
	const said = squeeze(textsOf(session.messages, "text"));
	return wanted.filter((text) => said.includes(text)).length >= wanted.length * 0.9;
}

function textsOf(messages: readonly ImportMessage[], type: "text" | "thinking"): string {
	return messages
		.flatMap((message) => (message.role === "assistant" ? message.parts : []))
		.flatMap((part) => (part.type === type ? [part.text] : []))
		.join("\n");
}

/** The sessions' calls by every id an item may name them with: several where a model counts its calls anew. */
function callsOf(sessions: readonly NativeSession[]): Map<string, NativeCall[]> {
	const calls = new Map<string, NativeCall[]>();
	for (const { id: session, messages } of sessions) {
		const results = new Map(
			messages.flatMap((message) => (message.role === "result" ? [[message.call, message]] : [])),
		);
		for (const message of messages) {
			if (message.role !== "assistant") continue;
			for (const part of message.parts) {
				if (part.type !== "call") continue;
				const call = { part, result: results.get(part.id), by: message, session };
				const id = part.id.replace(/#\d+$/, "");
				// OpenAI's ids are two joined by a bar, of which T3 kept one.
				for (const name of new Set([id, ...id.split("|")])) calls.set(name, [...(calls.get(name) ?? []), call]);
			}
		}
	}
	return calls;
}

/** Which call it is, over all sessions: a fork's session repeats its calls, and a counted id (`read:0`) says little. */
function callKey(part: NativeCall["part"], at: number): string {
	return COUNTED.test(part.id) ? `${part.id} ${at} ${JSON.stringify(part.args)}` : part.id;
}

/**
 * The native call an item names, by its whole id or a part of it (`<turn>:<call>`), of those not `used`: with several,
 * the one with the item's own command or arguments, then the nearest in time.
 */
function nativeCall(
	item: Row,
	calls: ReadonlyMap<string, readonly NativeCall[]>,
	used: ReadonlySet<string>,
): NativeCall | undefined {
	const native = item.nativeItemRef?.nativeId;
	if (typeof native !== "string" || item.type === "reasoning" || item.type === "assistant_message") return undefined;
	const found =
		calls.get(native) ??
		native
			.split(/[:|/]/)
			.flatMap((piece) => (piece.length >= 8 ? [calls.get(piece)] : []))
			.find((list) => list !== undefined);
	const free = (found ?? []).filter(({ part, by }) => !used.has(callKey(part, by.at)));
	if (free.length < 2) return free[0];
	const input = typeof item.input === "string" ? item.input : (item.input?.command ?? item.input);
	const agrees = ({ part }: NativeCall) =>
		input !== undefined && (part.args.command === input || JSON.stringify(part.args) === JSON.stringify(input));
	const at = timeOf(item.startedAt ?? item.completedAt);
	const away = ({ by }: NativeCall) => Math.abs(by.at - at);
	return free.sort((a, b) => Number(agrees(b)) - Number(agrees(a)) || away(a) - away(b))[0];
}

function callStep(item: Row, { part, result }: NativeCall, by: NativeCall["by"]): Step {
	// The session's own times: T3 stamps an item anew when it recovers a thread after a restart.
	const { at } = by;
	const end = Math.max(at, result?.at ?? at);
	const exitCode =
		typeof item.exitCode === "number" && item.exitCode !== 0 ? { exitCode: item.exitCode, failed: true } : {};
	const answer: ResultMessage | undefined =
		result === undefined
			? undefined
			: {
					...result,
					...exitCode,
					...(result.diff === undefined && item.type === "file_change" && item.diffStr
						? { diff: numbered(String(item.diffStr)) }
						: {}),
				};
	return {
		kind: "part",
		at,
		end,
		id: String(item.id),
		provider: by.provider,
		model: by.model,
		part,
		...(answer === undefined ? {} : { result: answer }),
	};
}

/** A native session's messages as steps. */
function stepsOf(messages: readonly ImportMessage[]): Step[] {
	const results = new Map(messages.flatMap((message) => (message.role === "result" ? [[message.call, message]] : [])));
	return messages.flatMap((message): Step[] => {
		if (message.role === "result") return [];
		if (message.role !== "assistant") return [{ kind: "message", at: message.at, message }];
		// Every part keeps the answer's time and overlaps the next: they stay one answer.
		return message.parts.map((part, index) => {
			const result = part.type === "call" ? results.get(part.id) : undefined;
			return {
				kind: "part",
				at: message.at,
				end: message.at + 1,
				id: index === 0 ? message.id : `${message.id}:${index}`,
				provider: message.provider,
				model: message.model,
				part,
				...(result === undefined ? {} : { result }),
			};
		});
	});
}

/** What `session` has from `since` on that `steps` lack: calls, thinking, texts and the summaries of its compactions. */
function missingOf(session: NativeSession, steps: readonly Step[], used: ReadonlySet<string>, since: number): Step[] {
	const known = (type: "text" | "thinking") =>
		squeeze(
			steps.flatMap((step) => (step.kind === "part" && step.part.type === type ? [step.part.text] : [])).join(""),
		);
	const texts = { text: known("text"), thinking: known("thinking") };
	return stepsOf(session.messages).filter((step) => {
		if (step.at < since) return false;
		if (step.kind === "message") return step.message.role === "summary";
		if (step.part.type === "call") return !used.has(callKey(step.part, step.at));
		return !texts[step.part.type].includes(squeeze(step.part.text).slice(0, 80));
	});
}

/** `steps` in their order, each of `extra` before the first step not earlier than it. */
function inserted(steps: readonly Step[], extra: readonly Step[]): Step[] {
	const waiting = [...extra].sort((a, b) => a.at - b.at);
	const all: Step[] = [];
	for (const step of steps) {
		while (waiting.length > 0 && waiting[0]!.at <= step.at) all.push(waiting.shift()!);
		all.push(step);
	}
	return [...all, ...waiting];
}

/**
 * The steps as messages: an answer is its thinking and text with the calls after them, then their results. A call
 * that started before the last one ended ran beside it, in the same answer.
 */
export function answersOf(steps: readonly Step[]): ImportMessage[] {
	type Open = { message: AssistantMessage & { parts: AssistantPart[] }; results: ResultMessage[]; end: number };
	const messages: ImportMessage[] = [];
	const ids = new Set<string>();
	const unique = (id: string) => {
		let free = id;
		for (let count = 2; ids.has(free); count++) free = `${id}#${count}`;
		ids.add(free);
		return free;
	};
	let open: Open | undefined;
	const close = () => {
		if (open !== undefined) messages.push(open.message, ...open.results);
		open = undefined;
	};
	const calls = new Set<string>();
	const callIds = new Set<string>();
	for (const step of steps) {
		if (step.kind === "message") {
			close();
			messages.push({ ...step.message, id: unique(step.message.id) });
			continue;
		}
		let { part } = step;
		if (part.type === "call") {
			// Seen before: a fork's native session repeats what it inherited.
			const key = callKey(part, step.at);
			if (calls.has(key)) continue;
			calls.add(key);
			let { id } = part;
			for (let count = 2; callIds.has(id); count++) id = `${part.id}~${count}`;
			callIds.add(id);
			part = { ...part, id };
		}
		const called: boolean = open?.message.parts.some(({ type }) => type === "call") ?? false;
		const same: boolean = open?.message.model === step.model && open.message.provider === step.provider;
		if (open !== undefined && (!same || (called && (part.type !== "call" || step.at >= open.end)))) close();
		open ??= {
			message: {
				role: "assistant",
				id: unique(step.id),
				at: step.at,
				provider: step.provider,
				model: step.model,
				parts: [],
			},
			results: [],
			end: 0,
		};
		open.message.parts.push(part);
		if (part.type === "call") {
			open.end = Math.max(open.end, step.end);
			if (step.result !== undefined)
				open.results.push({ ...step.result, id: unique(step.result.id), call: part.id });
		}
	}
	close();
	return messages;
}

/** A tool's output as T3 keeps it: a text, `{ content: [...] }` or a list of blocks. */
function outputOf(output: Row): { text: string; images: ImportImage[] } {
	if (output === null || output === undefined) return { text: "", images: [] };
	const blocks = Array.isArray(output) ? output : Array.isArray(output.content) ? output.content : undefined;
	if (blocks === undefined || !blocks.every((block: Row) => block?.type === "text" || block?.type === "image"))
		return { text: json(output), images: [] };
	const images = blocks.flatMap((block: Row) => {
		const data = block.data ?? block.source?.data;
		const mimeType = block.mimeType ?? block.source?.media_type;
		return block.type === "image" && typeof data === "string" && data !== "" && mimeType ? [{ data, mimeType }] : [];
	});
	const texts = blocks.flatMap((block: Row) => (block.type === "text" ? [String(block.text ?? "")] : []));
	const lost = blocks.filter((block: Row) => block.type === "image").length - images.length;
	if (lost > 0) texts.push(`(${lost} image${lost === 1 ? "" : "s"} not kept by T3 Code)`);
	return { text: texts.join("\n"), images };
}

function tokensOf(item: Row): string {
	const { beforeTokenCount: before, afterTokenCount: after } = item;
	return before ? `${before} tokens before${after ? `, ${after} after` : ""}` : "";
}

/** A unified diff as Pi's edit tool shows one: each line after its sign and its number. */
export function numbered(diff: string): string {
	const lines: string[] = [];
	let from = 0;
	let to = 0;
	for (const line of diff.split("\n")) {
		const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
		if (hunk !== null) {
			if (lines.length > 0) lines.push("     ...");
			from = Number(hunk[1]);
			to = Number(hunk[2]);
		} else if (from + to === 0) continue;
		else if (line.startsWith("+")) lines.push(`+${to++} ${line.slice(1)}`);
		else if (line.startsWith("-")) lines.push(`-${from++} ${line.slice(1)}`);
		else if (line.startsWith(" ")) {
			lines.push(` ${to++} ${line.slice(1)}`);
			from++;
		}
	}
	return lines.join("\n");
}

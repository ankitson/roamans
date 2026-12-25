// Reads T3 Code threads over T3's HTTP API with a bearer token that may only read (`orchestration:read`). The token is
// read from its file for each request, so a rotated one is used at once, and is never logged or put in an answer.

import { readFile } from "node:fs/promises";
import type { T3Settings } from "./t3-settings.ts";
import { readThread, type ThreadSeen } from "./t3-thread.ts";

/** A thread read: what it does, that T3 has no such thread, or why T3 could not be read this time. */
export type ThreadRead =
	| { readonly kind: "seen"; readonly thread: ThreadSeen }
	| { readonly kind: "gone" }
	/** `refused`: T3 doesn't take the token, which waiting won't fix. */
	| { readonly kind: "failed"; readonly refused: boolean; readonly why: string };

/** What T3 says of itself: its environment's id, part of every thread's address, and the protocol its API speaks. */
type Environment = { readonly id: string; readonly protocol: string; readonly apiUrl: string };

/** How long T3 gets to answer. */
const ANSWER_MS = 15_000;

/** The end of a thread, without the bodies of its finished work: all runs, requests and subagents stay in it. */
const THREAD_QUERY = "deferWork=1&pruneOffWindowMessages=1";

/** T3's threads, read with the token (see the file's head). */
export class T3Client {
	readonly #settings: () => T3Settings;
	/** T3's environment, asked again after an answer that wasn't one: an updated T3 may speak another protocol. */
	#environment: Environment | undefined;

	/** `settings`: as they are now, asked at every use. */
	constructor(settings: () => T3Settings) {
		this.#settings = settings;
	}

	/** The id of the environment this T3 is; `undefined` while T3 can't be reached. */
	async environmentId(signal?: AbortSignal): Promise<string | undefined> {
		return (await this.#describe(signal).catch(() => undefined))?.id;
	}

	/** The page of thread `threadId` (T3's web route `/$environmentId/$threadId`); T3's start page before T3 was read. */
	threadUrl(threadId: string): string {
		const { webUrl, apiUrl } = this.#settings();
		if (this.#environment?.apiUrl !== apiUrl) return webUrl;
		return `${webUrl}/${encodeURIComponent(this.#environment.id)}/${encodeURIComponent(threadId)}`;
	}

	/** Reads thread `threadId` at `now`. Rejects only when `signal` aborts. */
	async read(threadId: string, now: number, signal?: AbortSignal): Promise<ThreadRead> {
		try {
			const token = (await readFile(this.#settings().tokenFile, "utf8")).trim();
			const { protocol } = await this.#describe(signal);
			const path = `/api/orchestration/threads/${encodeURIComponent(threadId)}/bounded?${THREAD_QUERY}`;
			const response = await this.#get(
				path,
				{ authorization: `Bearer ${token}`, "x-t3-orchestration-protocol": protocol },
				signal,
			);
			if (response.ok) {
				const thread = readThread(await response.json(), now);
				return thread === undefined
					? failed("T3 answered in a form this plugin doesn't know")
					: { kind: "seen", thread };
			}
			if (response.status === 401 || response.status === 403)
				return failed(`T3 refused the watch token (HTTP ${response.status})`, true);
			// Only T3's own word that the thread is gone counts, not any 404 of a server still starting.
			if (response.status === 404 && (await reasonOf(response)) === "thread_not_found") return { kind: "gone" };
			this.#environment = undefined;
			return failed(`T3 answered HTTP ${response.status}`);
		} catch (error) {
			signal?.throwIfAborted();
			return isNoTokenFile(error)
				? failed("the T3 watch token file is missing or unreadable", true)
				: failed("T3 could not be reached");
		}
	}

	async #describe(signal: AbortSignal | undefined): Promise<Environment> {
		const { apiUrl } = this.#settings();
		if (this.#environment?.apiUrl === apiUrl) return this.#environment;
		const response = await this.#get("/.well-known/t3/environment", {}, signal);
		const { environmentId, orchestrationProtocolVersion } = (await response.json()) as Record<string, unknown>;
		if (typeof environmentId !== "string") throw new Error("t3-watch: no T3 environment answers here");
		this.#environment = { id: environmentId, protocol: String(orchestrationProtocolVersion ?? 2), apiUrl };
		return this.#environment;
	}

	#get(path: string, headers: Readonly<Record<string, string>>, signal: AbortSignal | undefined): Promise<Response> {
		const late = AbortSignal.timeout(ANSWER_MS);
		return fetch(`${this.#settings().apiUrl}${path}`, {
			headers,
			// The token goes to T3 alone.
			redirect: "error",
			signal: signal === undefined ? late : AbortSignal.any([signal, late]),
		});
	}
}

const failed = (why: string, refused = false): ThreadRead => ({ kind: "failed", refused, why });

/** The `reason` of T3's error answer. */
async function reasonOf(response: Response): Promise<unknown> {
	const body: unknown = await response.json().catch(() => undefined);
	return typeof body === "object" && body !== null && "reason" in body ? body.reason : undefined;
}

/** Whether `error` is the token file's, not the network's. */
const isNoTokenFile = (error: unknown) =>
	error instanceof Error && "code" in error && "path" in error && typeof error.path === "string";

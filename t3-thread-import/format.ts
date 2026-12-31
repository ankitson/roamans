// The neutral format every reader writes and the plugin imports: one conversation as plain JSON, close to what an agent
// harness keeps (messages, thinking, tool calls with their results) and free of anything one app alone knows. A bundle
// is a folder with one such file per thread.

/** The format's name and version, first in every file: a file of another version is refused, never guessed at. */
export const THREAD_FORMAT = "t3-thread-import/1";

export type ImportImage = { readonly mimeType: string; readonly data: string };

/** One JSON value, as tool arguments are. */
export type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json };

export type AssistantPart =
	| { readonly type: "text"; readonly text: string }
	| { readonly type: "thinking"; readonly text: string }
	| {
			readonly type: "call";
			/** Unique in the thread; a result names it. */
			readonly id: string;
			readonly name: string;
			readonly args: { readonly [key: string]: Json };
	  };

/** What every message has: an id that stays the same when the source is read again, and its time (epoch ms). */
type Common = { readonly id: string; readonly at: number };

export type UserMessage = Common & {
	readonly role: "user";
	readonly text: string;
	readonly images?: readonly ImportImage[];
	/** Who said it when it was not the person: another agent, a schedule. */
	readonly from?: string;
};
export type AssistantMessage = Common & {
	readonly role: "assistant";
	readonly provider: string;
	readonly model: string;
	readonly parts: readonly AssistantPart[];
};
export type ResultMessage = Common & {
	readonly role: "result";
	/** The call it answers. */
	readonly call: string;
	readonly text: string;
	readonly images?: readonly ImportImage[];
	readonly failed?: boolean;
	/** A command's nonzero exit code. */
	readonly exitCode?: number;
	/** What an edit changed, as numbered `+`/`-` lines. */
	readonly diff?: string;
};
/** The source compacted here: later requests saw this text instead of everything before it. */
export type SummaryMessage = Common & { readonly role: "summary"; readonly text: string };
/** Something the source showed people that was no message of the conversation. Shown, never sent to a model. */
export type NoticeMessage = Common & { readonly role: "notice"; readonly title: string; readonly text: string };

export type ImportMessage = UserMessage | AssistantMessage | ResultMessage | SummaryMessage | NoticeMessage;

export type ImportThread = {
	readonly format: typeof THREAD_FORMAT;
	/** Where it is from: together the key that keeps a second run from importing it again. */
	readonly source: { readonly app: string; readonly id: string };
	readonly title: string;
	readonly createdAt: number;
	/** `settled`: done, but not put away. */
	readonly state: "active" | "settled" | "archived";
	/** The project it was in: a workspace of its own in Pi. */
	readonly project?: { readonly title: string; readonly folder: string };
	/** The folder its agent worked in. */
	readonly folder?: string;
	readonly messages: readonly ImportMessage[];
	/** What the reader found and left out, by kind. */
	readonly leftOut: { readonly [kind: string]: number };
};

/** A thread's key: the same thread read again has the same one. */
export function threadKey({ source }: Pick<ImportThread, "source">): string {
	return `${source.app}:${source.id}`;
}

/** Reads a bundle's file. */
export function parseThread(json: string): ImportThread {
	const thread = JSON.parse(json) as ImportThread;
	if (thread?.format !== THREAD_FORMAT) throw new Error(`not a ${THREAD_FORMAT} file`);
	const ids = new Set<string>();
	for (const { id } of thread.messages) {
		if (ids.has(id)) throw new Error(`message id ${id} is used twice`);
		ids.add(id);
	}
	return thread;
}

/** What a thread holds, or what a session got of it. */
export type Counts = {
	user: number;
	assistant: number;
	texts: number;
	thinking: number;
	calls: number;
	results: number;
	images: number;
	summaries: number;
	notices: number;
};

export function noCounts(): Counts {
	return {
		user: 0,
		assistant: 0,
		texts: 0,
		thinking: 0,
		calls: 0,
		results: 0,
		images: 0,
		summaries: 0,
		notices: 0,
	};
}

export function countThread(messages: readonly ImportMessage[]): Counts {
	const counts = noCounts();
	for (const message of messages) {
		if (message.role === "assistant") {
			counts.assistant++;
			for (const { type } of message.parts)
				counts[type === "text" ? "texts" : type === "thinking" ? "thinking" : "calls"]++;
		} else if (message.role === "result") counts.results++;
		else if (message.role === "summary") counts.summaries++;
		else if (message.role === "notice") counts.notices++;
		else counts.user++;
		if (message.role === "user" || message.role === "result") counts.images += message.images?.length ?? 0;
	}
	return counts;
}

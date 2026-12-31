// The import on a session's worker, the only one that may write its history. Every entry is a Durable `write`
// submission, as the sessions plugin's own chat messages are: it starts no run, and its request id makes a second one
// find the first.

import type { Context } from "@earendil-works/pi-roam/v1";
import { allow, constant, defineFacet, deny, forbidden, until } from "@earendil-works/pi-roam/v1";
import type { Conversation, EntryDraft, EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { type OpenHarness, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { type HistoryEntry, NOTICE } from "./entries.ts";
import { type Counts, noCounts } from "./format.ts";
import { SessionHistory } from "./own.ts";

export default defineFacet((host) => {
	host.serve(
		SessionHistory,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const open = async (ctx: Context) => {
				const opened = (await until(harness, (value) => value !== undefined, ctx))!;
				await opened.ready(ctx);
				return { opened, conversation: await opened.durable.root(ctx) };
			};
			return {
				append: async ({ entries }, ctx) => {
					const { opened, conversation } = await open(ctx);
					// Cast: the server's part of this plugin made them (`entriesOf`).
					for (const entry of entries as unknown as readonly HistoryEntry[])
						await append(opened, conversation, entry, ctx);
					return null;
				},
				counts: async (_args, ctx) => countEntries((await open(ctx)).conversation, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "server" ? allow({}) : deny("t3-thread-import: the server only writes history"),
				),
		},
	);
});

async function append(
	open: OpenHarness,
	conversation: Conversation,
	{ request: requestId, kind, data, model, head }: HistoryEntry,
	context: Context,
): Promise<void> {
	if (open.closing) throw forbidden("t3-thread-import: this session's work ended");
	await conversation.commit(async (tx) => {
		if ((await tx.submissionByRequest(conversation.id, requestId)) !== undefined) return;
		let first = head === "self" ? head : undefined;
		if (typeof head === "object") {
			const kept = (await tx.submissionByRequest(conversation.id, head.request))?.entry;
			if (kept === undefined) throw new Error(`t3-thread-import: no entry for ${head.request}`);
			first = kept as never;
		}
		// Cast: `entriesOf` makes Durable's own messages, which its types can't see through the wire's JSON.
		const entry = {
			kind,
			...(data === undefined ? {} : { data }),
			...(model === undefined ? {} : { model }),
			...(first === undefined ? {} : { head: first }),
		} as unknown as EntryDraft;
		await conversation.admit(tx, { type: "write", requestId, entry });
	}, context);
}

async function countEntries(conversation: Conversation, context: Context): Promise<Counts> {
	const counts = noCounts();
	let cursor: Parameters<Conversation["entries"]>[2];
	do {
		const page = await conversation.entries({ order: "ascending" }, 200, cursor, context);
		for (const entry of page.items) countEntry(entry, counts);
		cursor = page.next;
	} while (cursor !== undefined);
	return counts;
}

function countEntry({ kind, model }: EntryRecord, counts: Counts): void {
	if (kind === NOTICE) counts.notices++;
	else if (kind === "pi.compaction") counts.summaries++;
	else
		for (const message of model ?? []) {
			if (message.role === "user") counts.user++;
			else if (message.role === "toolResult") counts.results++;
			else if (message.role === "assistant") {
				counts.assistant++;
				for (const { type } of message.content)
					counts[type === "text" ? "texts" : type === "thinking" ? "thinking" : "calls"]++;
			}
			if ((message.role === "user" || message.role === "toolResult") && typeof message.content !== "string")
				counts.images += message.content.filter(({ type }) => type === "image").length;
		}
}

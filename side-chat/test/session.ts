// A session on the stand-in model, and its conversations as a person reaches them.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { CompatibleKind, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { makeWorkspace, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, type PagePerson, type TestServer, within } from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import type { StandInModel } from "./stand-in-model.ts";

/** What a test does as one person. */
export type As = <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) => Promise<T>;

/** A new session of `owner`'s below Pi whose agent runs on `model`. */
export async function newSession(server: TestServer, model: StandInModel, owner: PagePerson) {
	const definition = { id: "vendor/stand-in", contextWindow: 200_000, maxTokens: 8_000 };
	const provider = { baseUrl: model.baseUrl, api: "openai-completions", apiKey: "none", models: [definition] };
	await writeFile(join(server.dataDir, "models.json"), JSON.stringify({ providers: { gateway: provider } }));
	await (await server.host.registry(ServerRuntime, context)).value.config.reconcile(context);
	return server.host.root(async (ctx): Promise<{ readonly pi: WorkspaceId; readonly session: SessionId }> => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const kept = await ctx.get(ThingsList, { workspace: pi, kind: CompatibleKind.name, from: "here" });
		const [row] = (await until(kept.list, (list) => list.rows.length > 0, within("the provider", ctx))).rows;
		const gateway = row!.thing as unknown as ProviderId;
		const input = { model: { provider: gateway, model: ids.model("vendor/stand-in"), thinking: "off" } as const };
		const by = { kind: "person", person: owner.person } as const;
		const made = await makeWorkspace(things, SessionWorkspace, { workspace: pi, name: "Chat", input, by }, ctx);
		return { pi, session: sessionOf(made.workspace) };
	}, context);
}

/** Runs as `person` with a client of their own. */
export function as(server: TestServer, person: PagePerson): As {
	return async (fn) => {
		const client = await server.client(person, context);
		try {
			return await client.root(fn, context);
		} finally {
			await client.close?.(context);
		}
	};
}

/** The session's agent thing and its main conversation. */
export async function agentOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return { agent, main };
}

/** Sends `text` to `conversation` (left out: the main one). */
export function send(me: As, session: SessionId, text: string, conversation?: ConversationKey): Promise<unknown> {
	return me(async (ctx) => {
		const to = conversation ?? (await agentOf(session, ctx)).main;
		const feed = withTicks(await ctx.get(AgentConversation, { session, conversation: to }), "send")!;
		return feed.submit({ parts: [text], whenBusy: "followUp", requestId: uuidv7() }, ctx);
	});
}

/** What was said in `conversation` (left out: the main one), once its agent answered `text` and is idle. */
export function answered(me: As, session: SessionId, text: string, conversation?: ConversationKey): Promise<string[]> {
	return me(async (ctx) => {
		const of = conversation ?? (await agentOf(session, ctx)).main;
		const feed = withTicks(await ctx.get(AgentConversation, { session, conversation: of }), "read")!;
		const done = (view: unknown) => {
			const now = view as ConversationView | null;
			const live = now?.docs["pi.live"] as { readonly run?: unknown } | undefined;
			return now !== null && live?.run === undefined && said(now).at(-1) === `assistant: ${text}`;
		};
		return said((await until(feed.view, done, within(`"${text}"`, ctx))) as ConversationView);
	});
}

/** A conversation's messages: who, and the last text of each (an input's words come after its sender block). */
function said(view: ConversationView): string[] {
	return view.entries.flatMap(({ model }) =>
		(model ?? []).flatMap((message) => {
			if (message.role !== "user" && message.role !== "assistant") return [];
			const text =
				typeof message.content === "string"
					? message.content
					: message.content.findLast((part) => part.type === "text")?.text;
			return text === undefined ? [] : [`${message.role}: ${text}`];
		}),
	);
}

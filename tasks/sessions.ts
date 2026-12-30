// Pi session lifecycle: resolve the model, create or resume the session, then send the task exactly once.
import {
	type Ctx,
	forbidden,
	type Host,
	invalid,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	sessionOf,
	until,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { callerKey, makeWorkspace, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { firstMessage, type SessionStanding, sessionName, startStep } from "./cards.ts";
import { messages } from "./messages.ts";
import type { BoardStore } from "./own.server.ts";
import { type Card, CREATOR, type StartTarget, type TaskId } from "./own.ts";
import { hasSession } from "./store.ts";

const archivedSession = () =>
	invalid(
		"args",
		"tasks: this task's session is archived: restore it from the Archive to go on with it, or remove it there to start a new one",
		{ message: messages.message("archivedSession") },
	);

/** The session chosen for a task can't take it now: nothing was linked or sent. */
const noTarget = () =>
	invalid("args", "tasks: the session chosen for this task is archived or removed: choose another", {
		message: messages.message("noTarget"),
	});

/** Refuses a person who may not write to the agent of `session`: the task is delivered as the server, in their name. */
async function checkMaySend(session: WorkspaceId, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const { principal } = ctx;
	if (principal === undefined) throw forbidden("tasks: people only", { message: messages.message("peopleOnly") });
	const access = await ctx.get(SessionAccess, { session: sessionOf(session), callerKey: callerKey(principal) });
	try {
		const answer = await until(access.answer, (now) => now !== undefined, ctx);
		if (answer?.ticks.includes("send") !== true)
			throw forbidden("tasks: you may not write to this session", { message: messages.message("mayNotSend") });
	} finally {
		access.release();
	}
}

/** How `session` stands in Pi, as the onboarding plugin asks for its own: a removed one is left out of the answer. */
export async function standingOf(
	session: WorkspaceId | undefined,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<SessionStanding> {
	if (session === undefined) return "none";
	const [state] = await (await ctx.get(Things, {})).archivedOf({ workspaces: [session] }, ctx);
	return state === undefined ? "removed" : state.archived ? "archived" : "live";
}

/** How long a start waits for the providers' models before it goes by those it has. */
const OFFERS_WAIT_MS = 10_000;

/**
 * The model a new session in `pi` starts with, as Coding's start screen picks it: the session defaults' (`undefined`:
 * the make takes it from them itself), else the first model the nearest provider offers, at the medium level (the
 * offers read as the server, through `host`). Refused with none: a session with no model could only fail its first
 * run.
 */
async function startModel(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	pi: WorkspaceId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<ModelChoice | undefined> {
	if ((await nearestDefaults(pi, ctx)).model !== null) return undefined;
	const rows = await host.root(async (root) => {
		const models = await root.get(SessionModels, { workspace: pi, agents: "new" });
		// The offers are complete once every provider's models are in: waited for, but not for long.
		const soon = withAbortSignal(AbortSignal.timeout(OFFERS_WAIT_MS), root);
		await until(models.complete, (complete) => complete === true, soon).catch(() => undefined);
		const offered = withTicks(models, "worker");
		return offered === undefined ? [] : offered.list({}, root);
	}, ctx);
	const row = rows.findLast((each) => each.models.length > 0);
	const first = row?.models[0];
	if (row === undefined || first === undefined)
		throw invalid("args", "tasks: no model to start a session with: sign in to a model provider first", {
			message: messages.message("noModel"),
		});
	return { provider: row.provider, model: first.model, thinking: "medium" };
}

// One guard per server facet, shared by all holders of the board.
export function sessionStarter() {
	const starting = new Set<TaskId>();
	return async (
		host: Pick<Host<PiRoamPrincipal>, "root">,
		store: Reference<typeof BoardStore>,
		task: TaskId,
		ctx: Ctx<PiRoamPrincipal>,
	) => {
		const principal = ctx.principal;
		if (principal?.kind !== "person")
			throw forbidden("tasks: only a person starts a session from a task", {
				message: messages.message("peopleOnly"),
			});
		if (starting.has(task))
			throw invalid("args", "tasks: this task's session is being started", {
				message: messages.message("starting"),
			});
		starting.add(task);
		try {
			const card = await store.get({ task }, ctx);
			const step = startStep({ session: await standingOf(card.session, ctx), sent: card.unsent !== true });
			if (step === "started") throw hasSession();
			if (step === "archived") throw archivedSession();

			let session = card.session;
			if (step === "make" || session === undefined) {
				// Its session was removed: the link names nothing any more.
				if (session !== undefined) await store.unlink({ task, session }, ctx);
				// The task's own choice, else the board's default; `null` is a new session, as for a task made in none.
				const chosen = card.startIn === undefined ? await defaultStart(store, ctx) : card.startIn;
				const target = chosen === CREATOR ? (card.creator ?? null) : chosen;
				if (target !== null) {
					if ((await standingOf(target, ctx)) !== "live") throw noTarget();
					await checkMaySend(target, ctx);
					await store.link({ task, session: target }, ctx);
					return await deliver(host, store, card, target, principal, ctx);
				}
				// A session in Pi, made by the person as Pi's own first run makes one (the onboarding plugin); what
				// its make leaves out (where it works, its model where the defaults name one) comes from the session
				// defaults.
				const things = await ctx.get(Things, {});
				const pi = await things.pi({}, ctx);
				const model = await startModel(host, pi, ctx);
				const made = await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: pi,
						name: sessionName(card.title),
						input: model === undefined ? {} : { model },
						by: { kind: "person", person: principal.person },
					},
					ctx,
				);
				session = made.workspace;
				try {
					await store.link({ task, session }, ctx);
				} catch (error) {
					// No card names it (the task went, or got a session meanwhile): put away, not left in the rail.
					await archiveOrphan(host, pi, session, ctx);
					throw error;
				}
			} else await checkMaySend(session, ctx);
			return await deliver(host, store, card, session, principal, ctx);
		} finally {
			starting.delete(task);
		}
	};
}

async function defaultStart(store: Reference<typeof BoardStore>, ctx: Ctx<PiRoamPrincipal>): Promise<StartTarget> {
	return (await until(store.defaultStart, (now) => now !== undefined, ctx)) as StartTarget;
}

/**
 * Says the task to `session` in the person's name and notes that it arrived. Delivered as the server, which alone the
 * session's control admits (as a widget's send is). Its id is the task's, so sending it again to that session (a Start
 * after a send that failed, or one that arrived without its answer) is the same message, taken once. A session at work
 * takes it when its run ends.
 */
async function deliver(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	store: Reference<typeof BoardStore>,
	card: Card,
	session: WorkspaceId,
	principal: Extract<PiRoamPrincipal, { kind: "person" }>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Card> {
	await host.root(
		async (root) =>
			(await root.get(SessionControl, { session: sessionOf(session) })).send(
				{
					text: firstMessage(card),
					author: { kind: "person", person: principal.person, name: principal.name },
					requestId: `task:${card.id}`,
					whenBusy: "followUp",
				},
				root,
			),
		ctx,
	);
	await store.sent({ task: card.id, session }, ctx);
	return store.get({ task: card.id }, ctx);
}

/** Archives session `session`, right below `pi`, as the server; a failure is reported, never thrown over the start's. */
async function archiveOrphan(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	pi: WorkspaceId,
	session: WorkspaceId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	try {
		await host.root(async (root) => {
			const move = withTicks(await root.get(Workspace, { workspace: pi }), "move");
			await move?.archiveWorkspace({ workspace: session, archived: true }, root);
		}, ctx);
	} catch (error) {
		reportError("tasks: a session made for a task it could not be linked to was not archived", error, ctx);
	}
}

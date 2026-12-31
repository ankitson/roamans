// The import on the server: it reads a bundle's threads one at a time, makes each one's session (in its project, in its
// folder) and hands its history to the session's worker. What it did is kept by each thread's own key, so a second run
// leaves finished threads alone and goes on with one it did not finish.

import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import {
	type Admit,
	allow,
	type Context,
	type Ctx,
	constant,
	defineFacet,
	deny,
	forbidden,
	invalid,
	map,
	method,
	nul,
	obj,
	oneOf,
	type PiRoamPrincipal,
	reportError,
	sessionOf,
	union,
	until,
	Workspace,
	type WorkspaceId,
	WorkspaceId as WorkspaceIdSchema,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	callerKey,
	makeWorkspace,
	OneThing,
	OwnerAccess,
	ServerRuntime,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ImportOptions, ImportState, Job, type Tally, Tally as TallySchema, ThreadImport } from "./contract.ts";
import { entriesOf, type HistoryEntry } from "./entries.ts";
import { type Counts, countThread, type ImportThread, noCounts, parseThread, threadKey } from "./format.ts";
import { SessionHistory } from "./own.ts";
import { threadImportPlugin } from "./plugin.ts";

/** At most this much history per call to a worker (one larger entry goes alone). */
const BATCH_BYTES = 1_000_000;
const BATCH_ENTRIES = 200;
const NAME_LENGTH = 200;
const APPS: Readonly<Record<string, string>> = { t3: "T3 Code", pi: "Pi", claude: "Claude Code" };

/** What was imported, by thread key, and the import that runs (a restart goes on with it). */
const Imports = threadImportPlugin.document("imports", {
	schema: obj({
		threads: map(obj({ session: WorkspaceIdSchema, state: oneOf("writing", "done") })),
		projects: map(WorkspaceIdSchema),
		job: union([Job, nul()]),
	}),
	version: 1,
	initial: () => ({ threads: {}, projects: {}, job: null }),
	persist: true,
	// Written once or twice per thread, so a checkpoint each time costs little.
	checkpointWhen: () => true,
});

/** The import itself: one for the server's life. */
const Importer = threadImportPlugin.local("importer", {
	version: 1,
	params: {},
	members: {
		progress: ImportState,
		check: method(ImportOptions, TallySchema),
		start: method(Job),
	},
});

const access: Admit<typeof ThreadImport, PiRoamPrincipal> = (_params, principal, self) => {
	if (principal.kind !== "person") return constant(deny("t3-thread-import: an owner of this Pi only"));
	const { owner } = self.get(OwnerAccess, { callerKey: callerKey(principal) });
	return self.derive([owner], ([is]) =>
		allow({ by: is === true ? { person: principal.person, name: principal.name } : null }),
	);
};

export default defineFacet((host) => {
	host.serve(Importer, (_params, self) => {
		const kept = self.document(Imports);
		const state = self.writable<ImportState>({ running: false, done: 0, total: 0 });
		const runtime = self.registry(ServerRuntime);
		const asServer = <T>(work: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>, context: Context) =>
			runtime.value.host.root(work, context);

		self.onLive(async (live) => {
			while (!aborted(live)) {
				const { job } = await until(kept, (value) => value.job !== null, live);
				if (job === null) return;
				state.set({ running: true, done: 0, total: 0 });
				try {
					const result = await run(job, live);
					state.set({ running: false, done: state.value.done, total: state.value.total, result });
				} catch (error) {
					if (aborted(live)) return;
					state.set({ running: false, done: state.value.done, total: state.value.total, error: messageOf(error) });
				}
				await kept.change((draft) => {
					draft.job = null;
				}, live);
			}
		});

		const run = async (job: Job, context: Context): Promise<Tally> => {
			const files = await bundleFiles(job.folder);
			const tally = emptyTally();
			for (const [index, file] of files.entries()) {
				context.abortSignal?.throwIfAborted();
				state.set({ running: true, done: index, total: files.length });
				try {
					const thread = parseThread(await readFile(join(job.folder, file), "utf8"));
					tally.threads++;
					if (kept.value.threads[threadKey(thread)]?.state === "done") {
						tally.known++;
						continue;
					}
					const archive = goesToArchive(thread, job);
					addCounts(
						tally.counts,
						await asServer((ctx) => importThread(thread, archive, job, tally, ctx), context),
					);
					if (archive) tally.archived++;
				} catch (error) {
					if (aborted(context)) throw error;
					// One thread that fails leaves the others; a second run goes on with it.
					reportError("t3-thread-import: a thread was not imported", error, context);
					tally.failures.push({ file, reason: messageOf(error) });
				}
			}
			state.set({ running: true, done: files.length, total: files.length });
			return tally;
		};

		const importThread = async (
			thread: ImportThread,
			archive: boolean,
			{ by }: Job,
			tally: Tally,
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<Counts> => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const key = threadKey(thread);
			const author = { kind: "person", person: by.person } as const;
			const parent = await projectOf(thread, pi, author, tally, ctx);
			let session = kept.value.threads[key]?.session;
			if (session === undefined) {
				const location = await locationOf(thread, ctx);
				const input = location === undefined ? {} : { location };
				const name = thread.title.slice(0, NAME_LENGTH);
				const made = await makeWorkspace(
					things,
					SessionWorkspace,
					{ workspace: parent, name, input, by: author },
					ctx,
				);
				session = made.workspace;
				await kept.change((draft) => {
					draft.threads[key] = { session: made.workspace, state: "writing" };
				}, ctx);
			}
			const history = await ctx.get(SessionHistory, { session: sessionOf(session) });
			// Cast: a `HistoryEntry` is plain JSON.
			for (const entries of batches(entriesOf(thread.messages, appOf(thread), by)))
				await history.append({ entries: entries as never }, ctx);
			const written = await history.counts({}, ctx);
			const lost = missing(countThread(thread.messages), written);
			if (lost !== undefined) throw new Error(`the session has ${lost}`);
			if (archive) {
				const place = withTicks(await ctx.get(Workspace, { workspace: parent }), "move");
				if (place === undefined) throw new Error("the project's sessions can't be archived");
				await place.archiveWorkspace({ workspace: session, archived: true }, ctx);
			}
			await kept.change((draft) => {
				draft.threads[key]!.state = "done";
			}, ctx);
			return written;
		};

		/** The thread's project: the one an import made or found before, one of that name in Pi, else a new one. */
		const projectOf = async (
			{ project }: ImportThread,
			pi: WorkspaceId,
			by: { readonly kind: "person"; readonly person: Job["by"]["person"] },
			tally: Tally,
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<WorkspaceId> => {
			if (project === undefined || !existsSync(project.folder)) return pi;
			const live = await projectsIn(pi, ctx);
			const known = kept.value.projects[project.folder];
			if (known !== undefined && [...live.values()].includes(known)) return known;
			let workspace = live.get(project.title.toLowerCase());
			if (workspace === undefined) {
				const input = { folder: project.folder } as never;
				const things = await ctx.get(Things, {});
				workspace = (await makeWorkspace(things, Project, { workspace: pi, name: project.title, input, by }, ctx))
					.workspace;
				tally.newProjects.push(project.title);
			}
			const found = workspace;
			await kept.change((draft) => {
				draft.projects[project.folder] = found;
			}, ctx);
			return found;
		};

		return {
			progress: self.derive([state], ([now]) => now),
			check: async (options, ctx): Promise<Tally> => {
				const tally = emptyTally();
				const live = await asServer(async (root) => {
					const things = await root.get(Things, {});
					return projectsIn(await things.pi({}, root), root);
				}, ctx);
				for (const file of await bundleFiles(options.folder)) {
					try {
						const thread = parseThread(await readFile(join(options.folder, file), "utf8"));
						tally.threads++;
						if (kept.value.threads[threadKey(thread)]?.state === "done") {
							tally.known++;
							continue;
						}
						if (goesToArchive(thread, options)) tally.archived++;
						addCounts(tally.counts, countThread(thread.messages));
						const { project } = thread;
						if (project === undefined || !existsSync(project.folder) || tally.newProjects.includes(project.title))
							continue;
						const known = kept.value.projects[project.folder];
						if (known !== undefined && [...live.values()].includes(known)) continue;
						if (!live.has(project.title.toLowerCase())) tally.newProjects.push(project.title);
					} catch (error) {
						tally.failures.push({ file, reason: messageOf(error) });
					}
				}
				return tally;
			},
			start: async (job, ctx) => {
				if (kept.value.job !== null) throw invalid("args", "t3-thread-import: an import runs already");
				await bundleFiles(job.folder);
				await kept.change((draft) => {
					draft.job = { ...job, by: { ...job.by } };
				}, ctx);
				return null;
			},
		};
	});

	host.serve(
		ThreadImport,
		(_params, _principal, { by }, self) => {
			const importer = self.get(Importer, {});
			const owner = () => {
				if (by === null) throw forbidden("t3-thread-import: only an owner of this Pi may import");
				return by;
			};
			return {
				progress: importer.progress,
				check: (options, ctx) => {
					owner();
					return importer.check(options, ctx);
				},
				start: (options, ctx) => importer.start({ ...options, by: owner() }, ctx),
			};
		},
		{ admit: access },
	);
});

const aborted = (context: Context): boolean => context.abortSignal?.aborted === true;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300);
const appOf = ({ source }: ImportThread) => APPS[source.app] ?? source.app;
const goesToArchive = ({ state }: ImportThread, { archiveSettled }: { readonly archiveSettled: boolean }) =>
	state === "archived" || (state === "settled" && archiveSettled);

type Building = { -readonly [K in keyof Tally]: Tally[K] } & {
	counts: Counts;
	newProjects: string[];
	failures: { file: string; reason: string }[];
};
const emptyTally = (): Building => ({
	threads: 0,
	known: 0,
	archived: 0,
	newProjects: [],
	counts: noCounts(),
	failures: [],
});

function addCounts(total: Counts, counts: Counts): void {
	for (const key of Object.keys(total) as (keyof Counts)[]) total[key] += counts[key];
}

/** What of `wanted` a session lacks, in words. It may have more: a result per cut-off call, the context's start. */
function missing(wanted: Counts, written: Counts): string | undefined {
	const lacks = (Object.keys(wanted) as (keyof Counts)[]).filter((key) => written[key] < wanted[key]);
	return lacks.length === 0 ? undefined : lacks.map((key) => `${written[key]} of ${wanted[key]} ${key}`).join(", ");
}

/** The bundle's files, in their order; refused for a folder without any. */
async function bundleFiles(folder: string): Promise<string[]> {
	const names = isAbsolute(folder) ? await readdir(folder).catch(() => []) : [];
	const files = names.filter((name) => name.endsWith(".json")).sort();
	if (files.length === 0)
		throw invalid("args", "t3-thread-import: no bundle there: give the full path of a folder with exported threads");
	return files;
}

/** The projects right below `workspace`, by their names in lower case. */
async function projectsIn(workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>): Promise<Map<string, WorkspaceId>> {
	const place = await ctx.get(Workspace, { workspace });
	const { rows } = await until(place.children, () => true, ctx);
	return new Map(
		rows.flatMap((row) => (row.kind === Project.name ? [[row.name.toLowerCase(), row.workspace] as const] : [])),
	);
}

/** The thread's folder on this device, while it is there: else the project's own, or a scratch folder. */
async function locationOf({ folder }: ImportThread, ctx: Ctx<PiRoamPrincipal>) {
	if (folder === undefined || !isAbsolute(folder) || !existsSync(folder)) return undefined;
	const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
	if (machine === "") return undefined;
	// This device's one thing implements the machine interface.
	return { kind: "folder" as const, location: { machine: machine as MachineId, folder: folder as never } };
}

export function* batches(entries: readonly HistoryEntry[]): Generator<HistoryEntry[]> {
	let batch: HistoryEntry[] = [];
	let bytes = 0;
	for (const entry of entries) {
		const size = JSON.stringify(entry).length;
		if (batch.length > 0 && (bytes + size > BATCH_BYTES || batch.length >= BATCH_ENTRIES)) {
			yield batch;
			batch = [];
			bytes = 0;
		}
		batch.push(entry);
		bytes += size;
	}
	if (batch.length > 0) yield batch;
}

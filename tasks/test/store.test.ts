import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import * as v1 from "@earendil-works/pi-roam/v1";
import { callerKey, openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import * as testing from "@earendil-works/pi-roam/v1/testing";
import { BoardStore } from "../own.server.ts";
import type { TaskId } from "../own.ts";
import { tasksPlugin } from "../plugin.ts";
import { StartsV1, serveStore } from "../store.ts";

const context = v1.BACKGROUND_CONTEXT;
const cto = testing.ids.workspace("cto");
const other = testing.ids.workspace("other");
const card = (id: string) => ({ id, title: id, description: "", priority: "none", column: "backlog", createdAt: 1 });

// The store as 0.3.0 declared it.
const OldStore = tasksPlugin.local("store", { version: 2, params: {}, members: { fill: v1.method(v1.obj({})) } });
const OldRows = tasksPlugin.table("tasks", {
	version: 1,
	columns: {
		id: v1.str(),
		at: v1.num(),
		card: v1.json(
			v1.obj({
				id: v1.str(),
				title: v1.str(),
				description: v1.str(),
				priority: v1.str(),
				column: v1.str(),
				createdAt: v1.num(),
			}),
			{ version: 1 },
		),
	},
	key: ["id"],
});
const OldDefault = tasksPlugin.document("default-start", {
	schema: v1.obj({ session: v1.opt(v1.WorkspaceId) }),
	version: 1,
	initial: () => ({}),
	persist: true,
	checkpointWhen: () => true,
});
const old = (session: v1.WorkspaceId | undefined) =>
	v1.defineFacet((host) => {
		host.serve(OldStore, (_params, self) => {
			const rows = self.table(OldRows);
			const starts = self.table(StartsV1);
			const defaultStart = self.document(OldDefault);
			return {
				fill: async (_args, ctx) => {
					await defaultStart.change((draft) => {
						if (session !== undefined) draft.session = session;
					}, ctx);
					return self.tx(async (tx) => {
						for (const id of ["follows", "fresh", "chosen"]) tx.put(rows, { id, at: 1, card: card(id) });
						tx.put(starts, { task: "fresh" as TaskId, target: null });
						tx.put(starts, { task: "chosen" as TaskId, target: other });
						return null;
					}, ctx);
				},
			};
		});
	});

for (const [had, now] of [
	[undefined, "creator"],
	[cto, cto],
] as const)
	it(`opens the board of 0.3.0, its default ${had === undefined ? "untouched" : "a session"}`, async () => {
		const dir = await mkdtemp(join(tmpdir(), "tasks-store-"));
		try {
			const path = join(dir, "store.db");
			await on(path, old(had), async (host) => {
				await (await host.get(OldStore, {}, context)).fill({}, context);
			});
			await on(
				path,
				v1.defineFacet((host) => serveStore(host)),
				async (host) => {
					const store = await host.get(BoardStore, {}, context);
					assert.equal(await v1.until(store.defaultStart, (value) => value !== undefined, context), now);
					const cards = await store.list({}, context);
					assert.deepEqual(
						new Map(cards.map(({ id, startIn }) => [id as string, startIn])),
						new Map<string, unknown>([
							["follows", undefined],
							["fresh", null],
							["chosen", other],
						]),
					);
					await store.setTaskStart({ task: "fresh" as TaskId, target: "creator" }, context);
					assert.equal((await store.get({ task: "fresh" as TaskId }, context)).startIn, "creator");
				},
			);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

/** A host on the store file at `path` with `facet` loaded, for `work`; closed after it. */
async function on(
	path: string,
	facet: v1.Facet<v1.PiRoamPrincipal>,
	work: (host: v1.Host<v1.PiRoamPrincipal>) => Promise<void>,
) {
	const store = await v1.openStore(v1.sqliteBackend(await openNodeSqliteDatabase(path)), context);
	const host = v1.createHost<v1.PiRoamPrincipal>({
		address: v1.Server(),
		principal: { kind: "server" },
		principalKey: callerKey,
		store,
		onError: (error) => assert.fail(error.kind),
	});
	try {
		await host.load([{ name: "tasks", facet }], context);
		await work(host);
	} finally {
		await host.close(context);
		await store.close(context);
	}
}

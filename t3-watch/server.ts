// The plugin on the server: the watches (a persisted document), the passes that look at the watched T3 threads
// (`watcher.ts`) while there are any, and what a session's worker may do with its own watches.

import {
	allow,
	arr,
	constant,
	defineFacet,
	deny,
	EpochMs,
	int,
	map,
	method,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	type SessionId,
	SessionId as SessionIdSchema,
	str,
	union,
	until,
} from "@earendil-works/pi-roam/v1";
import { ConfigFiles, configFile, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { ListedWatch, SessionWatches, T3ThreadId, WatchAnswer, WatchFields, WatchLabel, WatchStatus } from "./own.ts";
import { t3WatchPlugin } from "./plugin.ts";
import { T3Client } from "./t3-client.ts";
import { reportT3Settings, settingsOf, T3WatchFile } from "./t3-settings.ts";
import { Watcher } from "./watcher.ts";

const Progress = obj({
	status: WatchStatus,
	told: arr(str()),
	finishing: union([obj({ run: str(), since: int() }), nul()]),
});

const StoredWatch = obj({
	id: str(),
	session: SessionIdSchema,
	threadId: T3ThreadId,
	label: opt(WatchLabel),
	since: EpochMs,
	progress: Progress,
});

/** Every session's watches, by watch id. */
const Watches = t3WatchPlugin.document("watches", {
	schema: obj({ watches: map(StoredWatch) }),
	version: 1,
	initial: () => ({ watches: {} }),
	persist: true,
	// A few small rows: a checkpoint each time keeps it a single one.
	checkpointWhen: () => true,
});

const OfSession = { session: SessionIdSchema };

/** The watches of all sessions, and the passes over them: one for the server's life. */
const T3Watches = t3WatchPlugin.local("watches", {
	version: 1,
	params: {},
	members: {
		watch: method(obj({ ...OfSession, ...WatchFields }), WatchAnswer),
		unwatch: method(obj({ ...OfSession, threadId: T3ThreadId }), obj({ removed: int({ min: 0 }) })),
		list: method(obj(OfSession), arr(ListedWatch)),
		forget: method(obj(OfSession)),
	},
});

export default defineFacet((host, self) => {
	self.contribute(ConfigFiles, [T3WatchFile]);
	reportT3Settings(host);

	// A session removed for good takes its watches along.
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(T3Watches, {})).forget({ session }, ctx);
	});

	host.serve(
		SessionWatches,
		(_params, _principal, { session }, self) => {
			const watches = self.get(T3Watches, {});
			return {
				watch: (fields, ctx) => watches.watch({ ...fields, session }, ctx),
				unwatch: (fields, ctx) => watches.unwatch({ ...fields, session }, ctx),
				list: (_args, ctx) => watches.list({ session }, ctx),
			};
		},
		{ admit: workerOnly },
	);

	host.serve(T3Watches, (_params, self) => {
		const kept = self.document(Watches);
		const runtime = self.registry(ServerRuntime);
		const settings = self.follow(configFile(self, T3WatchFile).attach);
		const watcher = new Watcher({
			store: {
				all: () => Object.values(kept.value.watches),
				add: (watch, replaced, ctx) =>
					kept.change((draft) => {
						for (const id of replaced) delete draft.watches[id];
						draft.watches[watch.id] = {
							...watch,
							progress: { ...watch.progress, told: [...watch.progress.told] },
						};
					}, ctx),
				progress: (id, progress, ctx) =>
					kept.change((draft) => {
						const watch = draft.watches[id];
						if (watch !== undefined) watch.progress = { ...progress, told: [...progress.told] };
					}, ctx),
				remove: async (ids, ctx) => {
					if (ids.length === 0) return;
					await kept.change((draft) => {
						for (const id of ids) delete draft.watches[id];
					}, ctx);
				},
			},
			t3: new T3Client(() => settingsOf(settings.value)),
			// As the server, which alone may send for a plugin. The session's worker starts if it is down.
			wake: (session, { text, requestId }, ctx) =>
				runtime.value.host.root(
					async (root) =>
						(await root.get(SessionControl, { session })).send(
							{
								text,
								author: { kind: "plugin", plugin: t3WatchPlugin.name, name: "T3 Code" },
								requestId,
								whenBusy: "followUp",
							},
							root,
						),
					ctx,
				),
			now: Date.now,
		});
		self.onLive((ctx) =>
			watcher.run((live) => until(kept, ({ watches }) => Object.keys(watches).length > 0, live), ctx),
		);
		return {
			watch: ({ session, ...fields }, ctx) => watcher.watch(session, fields, ctx),
			unwatch: async ({ session, threadId }, ctx) => ({ removed: await watcher.unwatch(session, threadId, ctx) }),
			list: async ({ session }) => watcher.list(session),
			forget: async ({ session }, ctx) => {
				await watcher.forget(session, ctx);
				return null;
			},
		};
	});
});

/** A session's worker, for its own session alone. */
function workerOnly(_params: object, principal: PiRoamPrincipal) {
	return constant(
		principal.kind === "worker"
			? allow<{ session: SessionId }>({ session: principal.session })
			: deny("t3-watch: a session's worker only"),
	);
}

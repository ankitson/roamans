// The slugs added here, kept across restarts, and models.json in step with them: whatever writes that file (a script
// that lists a gateway's models anew) knows nothing of them, so the missing ones are put back at the start and whenever
// the file changes.

import {
	arr,
	type Context,
	type Ctx,
	type FacetHost,
	map,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	PluginError,
	reportError,
	type Static,
	sleep,
	str,
	until,
} from "@earendil-works/pi-roam/v1";
import { builtInKindOf, CompatibleKind, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { ServerRuntime, Things, thingIdFor } from "@earendil-works/pi-roam/v1/server";
import { Slug } from "./contract.ts";
import { messages } from "./messages.ts";
import { addSlug, changeModelsJson, fileStamp, removeSlug } from "./models-json.ts";
import { modelSlugsPlugin } from "./plugin.ts";

/** How often models.json is looked at while a slug is kept in it. */
const LOOK_MS = 2_000;

export const MODELS_FILE = "models.json";

/**
 * The listed model a slug is a variant of; `shown`: its fields as JSON (a document has no open values), for one the file
 * doesn't have (a built-in provider's own).
 */
const Base = { base: opt(Slug), shown: opt(str()) };

/** `key`: its provider's name in models.json; without one the provider keeps the slug itself. */
const SavedSlug = obj({ provider: ProviderId, slug: Slug, ...Base, key: opt(str()) });
type SavedSlug = Static<typeof SavedSlug>;

const SavedSlugs = modelSlugsPlugin.document("typed", {
	schema: obj({ slugs: map(SavedSlug) }),
	version: 1,
	initial: () => ({ slugs: {} }),
	persist: true,
	checkpointWhen: () => true,
});

const OneSlug = obj({ provider: ProviderId, slug: Slug });

/** The typed slugs of this Pi. It trusts its callers: `server.ts` decides who may do what. */
export const TypedSlugs = modelSlugsPlugin.local("typed-slugs", {
	version: 1,
	params: {},
	members: {
		all: arr(SavedSlug),
		/** Adds the slug to its provider's entry in models.json. */
		addToFile: method(obj({ provider: ProviderId, slug: Slug, ...Base })),
		/** Notes a slug its provider keeps itself. */
		note: method(OneSlug),
		/** Forgets the slug, and takes it out of models.json where it was put there. */
		remove: method(OneSlug),
	},
});

export function serveTypedSlugs(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TypedSlugs, (_params, self) => {
		const saved = self.document(SavedSlugs);
		const runtime = self.registry(ServerRuntime);
		// One change of the file at a time.
		let last: Promise<unknown> = Promise.resolve();
		const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
			const next = last.then(run);
			last = next.catch(() => undefined);
			return next;
		};
		const path = (context: Context) => modelsJsonPath(runtime.value, context);
		const inFile = () => Object.values(saved.value.slugs).filter(({ key }) => key !== undefined);

		const putBack = async (file: string): Promise<void> =>
			changeModelsJson(file, (providers) => {
				let changed = false;
				for (const { key, ...saved } of inFile()) {
					if (addSlug(providers, key!, saved)) changed = true;
				}
				return changed;
			});

		self.onLive(async (ctx) => {
			let seen: string | undefined;
			for (;;) {
				await until(saved, () => inFile().length > 0, ctx);
				try {
					const file = await path(ctx);
					// The stamp from before: a write during this look is seen by the next.
					const stamp = file === undefined ? undefined : await fileStamp(file);
					if (file !== undefined && stamp !== seen) {
						seen = stamp;
						await inTurn(() => putBack(file));
					}
				} catch (error) {
					// The file away for a moment, or not plain JSON any more: said once per version of the file.
					if (!isMissing(error))
						reportError("model-slugs: the typed slugs could not be put back in models.json", error, ctx);
				}
				await sleep(LOOK_MS, ctx);
			}
		});

		return {
			all: self.derive([saved], ([{ slugs }]) => Object.values(slugs)),
			addToFile: (added, ctx) =>
				inTurn(async () => {
					const file = await path(ctx);
					if (file === undefined) throw notFound();
					const pi = await (await ctx.get(Things, {})).pi({}, ctx);
					let key: string | undefined;
					await changeModelsJson(file, (providers) => {
						key = Object.keys(providers).find((name) => providerIdOf(pi, name) === added.provider);
						return key !== undefined && addSlug(providers, key, added);
					});
					if (key === undefined) throw notFound();
					await keep({ ...added, key }, ctx);
					return null;
				}),
			note: async (slug, ctx) => {
				await keep(slug, ctx);
				return null;
			},
			remove: ({ provider, slug }, ctx) =>
				inTurn(async () => {
					const id = idOf({ provider, slug });
					const key = saved.value.slugs[id]?.key;
					const file = key === undefined ? undefined : await path(ctx);
					if (key !== undefined && file !== undefined) {
						await changeModelsJson(file, (providers) => removeSlug(providers, key, slug));
					}
					await saved.change((draft) => {
						delete draft.slugs[id];
					}, ctx);
					return null;
				}),
		};

		async function keep(slug: SavedSlug, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
			await saved.change((draft) => {
				draft.slugs[idOf(slug)] = slug;
			}, ctx);
		}
	});
}

const idOf = ({ provider, slug }: Pick<SavedSlug, "provider" | "slug">) => `${provider} ${slug}`;

/** The provider made of the entry `key` of models.json: pi's built-in provider of that name, or an endpoint. */
function providerIdOf(pi: Parameters<typeof thingIdFor>[0], key: string): string {
	const BuiltIn = builtInKindOf(key);
	return BuiltIn === undefined ? thingIdFor(pi, CompatibleKind, key) : thingIdFor(pi, BuiltIn, key);
}

/** Where Pi Roam read the Pi's own models.json, if it did. */
async function modelsJsonPath(runtime: ServerRuntime, context: Context): Promise<string | undefined> {
	const report = (await runtime.config.reports(context)).find(({ name }) => name === MODELS_FILE);
	const source = report?.layers.find(({ layer }) => layer === "pi")?.sources[0]?.source;
	return source?.kind === "file" ? source.path : undefined;
}

function isMissing(error: unknown): boolean {
	return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function notFound(): PluginError {
	return new PluginError(modelSlugsPlugin.id("models-json"), "model-slugs: the provider's entry was not found", {
		message: messages.message("fileNotFound"),
	});
}

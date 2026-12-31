// The plugin on the server: who may add a slug to which provider. A provider of models.json is an owner's to change; one
// made in the app takes it through its own `setModel`, as the caller, so its own rules hold.

import {
	type Admit,
	allow,
	type Ctx,
	constant,
	defineFacet,
	deny,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	ThingPlace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { builtInKindOf, CompatibleKind, ModelProvider, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { callerKey, OwnerAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { ModelSlugs } from "./contract.ts";
import { messages } from "./messages.ts";
import { modelEntry } from "./model-entry.ts";
import { modelSlugsPlugin } from "./plugin.ts";
import { MODELS_FILE, serveTypedSlugs, TypedSlugs } from "./typed-slugs.ts";

const access: Admit<typeof ModelSlugs, PiRoamPrincipal> = (_params, principal, self) => {
	if (principal.kind === "server") return constant(allow({ owner: true }));
	if (principal.kind !== "person") return constant(deny("model-slugs: people only"));
	const { owner } = self.get(OwnerAccess, { callerKey: callerKey(principal) });
	return self.derive([owner], ([is]) => allow({ owner: is === true }));
};

export default defineFacet((host) => {
	serveTypedSlugs(host);
	host.serve(
		ModelSlugs,
		(_params, _principal, { owner }, self) => {
			const typed = self.get(TypedSlugs, {});
			return {
				typed: self.derive([typed.all], ([all]) =>
					owner ? all.map(({ provider, slug, key }) => ({ provider, slug, file: key !== undefined })) : [],
				),
				takers: async ({ providers }, ctx) => {
					const taken = await Promise.all(
						providers.map((provider) =>
							takerOf(provider, owner, ctx).then(
								() => true,
								() => false,
							),
						),
					);
					return providers.filter((_, at) => taken[at]);
				},
				add: async ({ provider, slug, base }, ctx) => {
					const { file, ref } = await takerOf(provider, owner, ctx);
					const shown = base === undefined ? undefined : (await ref.model({ model: base }, ctx)).effective;
					if (file)
						return typed.addToFile(
							{ provider, slug, ...(base === undefined ? {} : { base, shown: JSON.stringify(shown) }) },
							ctx,
						);
					const { models } = ref.config.value;
					// A custom model's own entry has what isn't shown, such as an address of its own.
					const own = models.find(({ id }) => id === base);
					const definition = modelEntry(
						slug,
						base === undefined ? undefined : { ...shown, ...own, id: base },
						models[0],
					);
					await ref.setModel({ model: slug, definition }, ctx);
					return typed.note({ provider, slug }, ctx);
				},
				remove: async ({ provider, slug }, ctx) => {
					const found = typed.all.value.find((one) => one.provider === provider && one.slug === slug);
					if (found === undefined) {
						throw invalid("args", "model-slugs: not a typed slug", { message: messages.message("notTyped") });
					}
					if (found.key !== undefined) {
						if (!owner) throw ownersOnly();
					} else if ((await (await ctx.get(Things, {})).kindOf({ thing: provider }, ctx)) !== null) {
						const { file, ref } = await takerOf(provider, owner, ctx);
						if (!file) await ref.setModel({ model: slug, definition: null }, ctx);
					} else if (!owner) throw ownersOnly();
					return typed.remove({ provider, slug }, ctx);
				},
			};
		},
		{ admit: access },
	);
});

/** `provider` as the caller may change it, and whether models.json keeps it; refused in words otherwise. */
async function takerOf(provider: ProviderId, owner: boolean, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(Things, {});
	const kept = await things.keptOf({ thing: provider }, ctx);
	if (kept !== null) {
		if (!owner) throw ownersOnly();
		// An administrator's file is not the Pi's to write.
		if (kept.file !== MODELS_FILE || kept.layer !== "pi") throw notConfigurable();
	}
	const Kind = configurableKind(await things.kindOf({ thing: provider }, ctx));
	if (Kind === undefined) throw notConfigurable();
	// As the caller: a place they aren't let into answers nothing.
	const place = await ctx.get(ThingPlace, { thing: provider });
	const held = await ctx.get(Kind.contract, { workspace: place.workspace.value, thing: provider as never });
	const ref = withTicks(held, "configure");
	if (ref === undefined) throw notConfigurable();
	return { file: kept !== null, ref };
}

/** The providers plugin's own kind named `kind`; another plugin's has no `setModel`. */
function configurableKind(kind: string | null) {
	if (kind === CompatibleKind.name) return CompatibleKind;
	const prefix = ModelProvider.name.slice(0, ModelProvider.name.lastIndexOf(".") + 1);
	const Kind = kind?.startsWith(prefix) ? builtInKindOf(kind.slice(prefix.length)) : undefined;
	return Kind?.name === kind ? Kind : undefined;
}

const ownersOnly = () =>
	forbidden(`${modelSlugsPlugin.name}: owners only`, { message: messages.message("ownersOnly") });
const notConfigurable = () =>
	forbidden(`${modelSlugsPlugin.name}: not configurable by the caller`, {
		message: messages.message("notConfigurable"),
	});

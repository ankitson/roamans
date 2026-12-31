// Adding and removing a slug on a real server: in models.json, put back after the file is replaced, and by whom.
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	ThingPlace,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { CredentialSignIn } from "@earendil-works/pi-roam/v1/auth";
import { CompatibleKind, type ModelId, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	owner,
	type PagePerson,
	person,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { ModelSlugs } from "../contract.ts";
import { gatewayOf, KEY, MODEL, modelsFile, writeModels } from "./pi-with-models.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const NITRO = `${MODEL.id}:nitro` as ModelId;
const BASE = MODEL.id as ModelId;

let t: TestServer;
let gateway: ProviderId;

beforeEach(async () => {
	t = await testServer({ plugins: [ROOT] }, context);
	await writeModels(t, JSON.stringify(modelsFile(), null, 2));
	({ gateway } = await gatewayOf(t));
});
afterEach(() => t?.close(context));

it("adds a slug, puts it back after the file is replaced, and removes it", async () => {
	const me = await owner(t, context);
	await as(me, async (slugs, ctx) => {
		assert.deepEqual(await slugs.takers({ providers: [gateway] }, ctx), [gateway]);
		await slugs.add({ provider: gateway, slug: NITRO, base: BASE }, ctx);
	});
	const expected = modelsFile();
	expected.providers.gateway.models.push({ ...MODEL, id: NITRO, name: "gpt-oss-20b · OR :nitro" });
	assert.deepEqual(await saved(), expected);
	assert.equal((await stat(join(t.dataDir, "models.json"))).mode & 0o777, 0o600);

	await writeModels(t, JSON.stringify(modelsFile()));
	while (!(await text()).includes(":nitro")) await new Promise((resolve) => setTimeout(resolve, 50));
	assert.deepEqual(await saved(), expected);

	await as(me, (slugs, ctx) => slugs.remove({ provider: gateway, slug: NITRO }, ctx));
	assert.deepEqual(await saved(), modelsFile());
	assert.deepEqual(t.errors, []);
});

it("refuses anyone but an owner, a slug with a space, and a file with comments", async () => {
	const add = { provider: gateway, slug: NITRO, base: BASE };
	const before = await text();
	await as(await person(t, { name: "Guest" }, context), async (slugs, ctx) => {
		assert.deepEqual(await slugs.takers({ providers: [gateway] }, ctx), []);
		await assert.rejects(slugs.add(add, ctx), /owners only/);
	});
	const me = await owner(t, context);
	await as(me, (slugs, ctx) => assert.rejects(slugs.add({ ...add, slug: "a b" as ModelId }, ctx)));
	assert.equal(await text(), before);

	const commented = `// mine\n${before}`;
	await writeModels(t, commented);
	await as(me, (slugs, ctx) =>
		assert.rejects(slugs.add(add, ctx), (error: Error) => {
			assert.match(error.message, /fileNotPlain/);
			assert.ok(!error.message.includes(KEY));
			return true;
		}),
	);
	assert.equal(await text(), commented);
});

it("adds a slug to a provider made in the app, by its own rules", async () => {
	const me = await owner(t, context);
	const provider = await appMade(me);
	const slug = "vendor/model:free" as ModelId;
	const base = "vendor/model" as ModelId;
	const before = await text();
	await as(await person(t, { name: "Guest" }, context), async (slugs, ctx) => {
		assert.deepEqual(await slugs.takers({ providers: [provider] }, ctx), []);
		await assert.rejects(slugs.add({ provider, slug, base }, ctx));
	});
	await as(me, async (slugs, ctx) => {
		assert.deepEqual(await slugs.takers({ providers: [provider] }, ctx), [provider]);
		const workspace = (await ctx.get(ThingPlace, { thing: provider })).workspace.value;
		const held = await ctx.get(CompatibleKind.contract, { workspace, thing: provider as never });
		const kind = withTicks(held, "configure")!;
		await kind.setModel(
			{ model: base, definition: { id: base, name: "Model", reasoning: true, contextWindow: 9_000 } },
			ctx,
		);
		await slugs.add({ provider, slug, base }, ctx);
		const { effective } = await kind.model({ model: slug }, ctx);
		assert.deepEqual([effective.name, effective.reasoning, effective.contextWindow], ["Model :free", true, 9_000]);
		await slugs.remove({ provider, slug }, ctx);
		await assert.rejects(kind.model({ model: slug }, ctx));
	});
	assert.equal(await text(), before);
	assert.deepEqual(t.errors, []);
});

/** A compatible endpoint a person makes, its key typed as in the app. */
async function appMade(me: PagePerson): Promise<ProviderId> {
	return clientOf(me, async (ctx) => {
		const signIn = await ctx.get(CredentialSignIn, {});
		const { flow, methods } = (await until(signIn.flows, (flows) => flows.length > 0, within("the flows", ctx))).find(
			(one) => String(one.flow) === CompatibleKind.name,
		)!;
		await signIn.start({ flow, method: methods[0]!.method }, ctx);
		const asked = await until(
			signIn.attempt,
			(attempt) => attempt?.status === "working" && attempt.prompt !== null,
			within("the question", ctx),
		);
		assert.ok(asked?.status === "working");
		await signIn.answer({ prompt: asked.prompt!.prompt, value: KEY }, ctx);
		const { attempt } = (await until(signIn.attempt, (one) => one?.status === "done", within("the key", ctx)))!;
		const { pi } = await gatewayOf(t);
		const make = withTicks(await ctx.get(Workspace, { workspace: pi }), "make")!;
		const connection = { api: "openai-completions", baseUrl: "http://127.0.0.1:9/v1" };
		const made = await make.makeThing(
			{ kind: CompatibleKind.name, name: "Mine", input: { connection, attempt } },
			ctx,
		);
		return made.thing as unknown as ProviderId;
	});
}

const text = () => readFile(join(t.dataDir, "models.json"), "utf8");
const saved = async () => JSON.parse(await text());

type Slugs = Awaited<ReturnType<typeof slugsOf>>;
const slugsOf = (ctx: Ctx<PiRoamPrincipal>) => ctx.get(ModelSlugs, {});

function as<T>(who: PiRoamPrincipal, fn: (slugs: Slugs, ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return clientOf(who, async (ctx) => fn(await slugsOf(ctx), ctx));
}

async function clientOf<T>(who: PiRoamPrincipal, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	const client = await t.client(who, context);
	try {
		return await client.root(fn, context);
	} finally {
		await client.close(context);
	}
}

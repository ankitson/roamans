// A Pi's models.json with one gateway, as a script writes it, and its provider thing.
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context, ThingsList, until, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CompatibleKind, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { type TestServer, within } from "@earendil-works/pi-roam/v1/testing";

export const KEY = "sk-stand-in";
export const MODEL = {
	id: "openrouter/openai/gpt-oss-20b",
	name: "gpt-oss-20b · OR",
	reasoning: true,
	contextWindow: 131_072,
	maxTokens: 32_768,
};
export const LONG_MODEL = { id: `openrouter/some-lab/${"very-long-".repeat(8)}model`, name: "Long one" };

export const modelsFile = () => ({
	providers: {
		gateway: {
			baseUrl: "http://127.0.0.1:9/v1",
			api: "openai-completions",
			apiKey: KEY,
			models: [MODEL, LONG_MODEL, { id: "openai/gpt-oss-120b", name: "gpt-oss-120b" }],
		},
		other: { baseUrl: "http://127.0.0.1:9/v2", api: "openai-completions", apiKey: KEY, models: [{ id: "one" }] },
	},
});

/** Replaces models.json in one step, as the script does. */
export async function writeModels(server: TestServer, text: string): Promise<void> {
	const path = join(server.dataDir, "models.json");
	await writeFile(`${path}.new`, text);
	await rename(`${path}.new`, path);
	await (await server.host.registry(ServerRuntime, context)).value.config.reconcile(context);
}

export async function gatewayOf(
	server: TestServer,
): Promise<{ readonly pi: WorkspaceId; readonly gateway: ProviderId }> {
	return server.host.root(async (ctx) => {
		const pi = await (await ctx.get(Things, {})).pi({}, ctx);
		const kept = await ctx.get(ThingsList, { workspace: pi, kind: CompatibleKind.name, from: "here" });
		const list = await until(kept.list, ({ rows }) => rows.length === 2, within("the providers", ctx));
		const row = list.rows.find(({ name }) => name === "gateway");
		return { pi, gateway: row!.thing as unknown as ProviderId };
	}, context);
}

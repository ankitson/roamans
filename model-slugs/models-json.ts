// models.json as this plugin changes it: read whole, one model added or removed, and written back in one step with
// everything else as it was. It holds keys, so nothing of it is ever logged, stored or answered.

import { randomUUID } from "node:crypto";
import { open, readFile, realpath, rename, rm, stat } from "node:fs/promises";
import { PluginError } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { type ModelEntry, modelEntry } from "./model-entry.ts";
import { modelSlugsPlugin } from "./plugin.ts";

type Providers = Record<string, { models?: ModelEntry[] } & Record<string, unknown>>;

/** The providers of models.json, changed in place; whether anything changed. */
type Change = (providers: Providers) => boolean;

/** Applies `change` to the file at `path`: atomic, mode 0600, and done again if someone else wrote it meanwhile. */
export async function changeModelsJson(path: string, change: Change): Promise<void> {
	// A link stays one: the file it names is replaced.
	const target = await realpath(path);
	for (let attempt = 0; attempt < 5; attempt++) {
		const before = await fileStamp(target);
		const text = await readFile(target, "utf8");
		const value = parsed(text);
		if (!change(value.providers)) return;
		const indent = /^\{\r?\n([ \t]+)/.exec(text)?.[1];
		const staged = `${target}.${randomUUID()}.tmp`;
		try {
			const file = await open(staged, "wx", 0o600);
			try {
				await file.writeFile(`${JSON.stringify(value, null, indent)}\n`);
				await file.sync();
			} finally {
				await file.close();
			}
			if ((await fileStamp(target)) !== before) continue;
			await rename(staged, target);
			return;
		} finally {
			await rm(staged, { force: true });
		}
	}
	throw refusedFile("fileBusy");
}

/** Which version of a file is there, without reading it. */
export async function fileStamp(path: string): Promise<string> {
	const { ino, mtimeMs, size } = await stat(path);
	return `${ino} ${mtimeMs} ${size}`;
}

/** A slug to add: `base`, the listed model it is a variant of, and its fields as JSON, for one the file doesn't have. */
export type AddedSlug = { readonly slug: string; readonly base?: string; readonly shown?: string };

/** Adds `slug` to the provider at `key`, unless it lists it; false too when the entry is gone. */
export function addSlug(providers: Providers, key: string, { slug, base, shown }: AddedSlug): boolean {
	const entry = ownEntry(providers, key);
	if (entry === undefined) return false;
	const models = entry.models ?? [];
	if (models.some(({ id }) => id === slug)) return false;
	const from =
		base === undefined
			? undefined
			: (models.find(({ id }) => id === base) ?? { ...(shown === undefined ? {} : JSON.parse(shown)), id: base });
	entry.models = [...models, modelEntry(slug, from, models[0])];
	return true;
}

export function removeSlug(providers: Providers, key: string, slug: string): boolean {
	const entry = ownEntry(providers, key);
	const left = entry?.models?.filter(({ id }) => id !== slug);
	if (entry?.models === undefined || left?.length === entry.models.length) return false;
	entry.models = left!;
	return true;
}

function ownEntry(providers: Providers, key: string) {
	return Object.hasOwn(providers, key) ? providers[key] : undefined;
}

/** The file's value; refused where it isn't plain JSON, as writing it back would lose its comments. */
function parsed(text: string): { providers: Providers } {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		// Without the parser's words: they quote the file.
		throw refusedFile("fileNotPlain");
	}
	const providers = isRecord(value) ? value.providers : undefined;
	const entries = isRecord(providers) ? Object.values(providers) : [undefined];
	const usable = entries.every(
		(entry) =>
			isRecord(entry) &&
			(entry.models === undefined || (Array.isArray(entry.models) && entry.models.every(isRecord))),
	);
	if (!usable) throw refusedFile("fileNotPlain");
	return value as { providers: Providers };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function refusedFile(text: "fileBusy" | "fileNotPlain"): PluginError {
	return new PluginError(modelSlugsPlugin.id("models-json"), `model-slugs: models.json was left as it was (${text})`, {
		message: messages.message(text),
	});
}

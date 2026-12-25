// Doom Roam on the server: the owner's games (`DoomRoamLibrary`), and the engines' pages with the games' files, to whoever
// has the owner's key.
import { timingSafeEqual } from "node:crypto";
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { pluginFile } from "@earendil-works/chord/plugins";
import { type Context, contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner, Http, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { DoomRoamLibrary, ENGINE_VERSIONS, type Engine, ISOLATE_COOKIE, PLAY_PATH } from "./contract.ts";
import { engineFile, FOR_GOOD, fileInParts, NOT_KEPT, pagePolicy, THREADS } from "./engine-files.ts";
import { freedoomFile, isFreedoom } from "./freedoom.ts";
import { doom3Files, type GameFile, type GameLibrary, gameLibrary, isBelow, shownPath } from "./game-library.ts";
import { asksIsolation, ISOLATED_PAGE } from "./isolation.ts";
import { doomRoamPlugin } from "./plugin.ts";
import { siteFile } from "./site-files.ts";
import { DoomRoamStore, serveDoomRoamStore } from "./store.ts";

/** The Pi's page may frame the games. */
const FRAMES: Readonly<Record<string, readonly string[]>> = { "frame-src": ["'self'"] };

const NOT_FOUND = { kind: "error", status: 404 } as const;

export default defineFacet((host) => {
	serveDoomRoamStore(host);
	host.serve(
		DoomRoamLibrary,
		(_params, _principal, _admitted, self) => {
			const store = self.get(DoomRoamStore, {});
			const runtime = self.registry(ServerRuntime);
			const look = async (ctx: Context) => {
				const { home, dataDir } = runtime.value;
				const chosen = await store.folders({}, ctx);
				const { folders, wads, doom3, soundfont } = await gameLibrary(await foldersOf(chosen), home);
				return {
					key: await store.key({}, ctx),
					folders: folders.map(({ path, found }) => ({ path: shownPath(path, home), found })),
					replaced: chosen.length === 0 && isBelow(await usualFolder(), join(dataDir, "plugin-copies")),
					wads: wads.map(({ name, tag, title, at, ultimate }) => ({
						name,
						tag,
						title,
						at: shownPath(at, home),
						...(ultimate === undefined ? {} : { ultimate }),
					})),
					...(doom3 === undefined ? {} : { doom3: shownPath(doom3, home) }),
					...(soundfont === undefined ? {} : { soundfont: soundfont.tag }),
				};
			};
			return {
				look: (_args, ctx) => look(ctx),
				lookIn: async ({ folders }, ctx) => {
					const named = folders.map((folder) => folder.trim()).filter((folder) => folder !== "");
					// The usual one alone is no choice: it stays the usual one wherever the plugin is.
					const usual = shownPath(await usualFolder(), runtime.value.home);
					const chosen = named.length === 1 && named[0] === usual ? [] : named;
					await store.setFolders({ folders: chosen }, ctx);
					return look(ctx);
				},
			};
		},
		{ admit: admitOwner },
	);
	contribute(host, doomRoamPlugin.id("pages"), (self) => {
		const store = self.get(DoomRoamStore, {});
		const runtime = self.registry(ServerRuntime);
		// As last looked for: again when a file asked for isn't in them, as after a start of the server.
		let library: GameLibrary | undefined;
		let doom3: ReadonlyMap<string, GameFile> | undefined;
		const lookAgain = async (ctx: Context): Promise<GameLibrary> => {
			library = await gameLibrary(await foldersOf(await store.folders({}, ctx)), runtime.value.home);
			return library;
		};
		/** Doom 3's files, the engine's shaders below them: the game's own go before. */
		const listDoom3 = async (ctx: Context): Promise<ReadonlyMap<string, GameFile>> => {
			const { doom3: folder } = await lookAgain(ctx);
			const shaders = await doom3Files(pluginFile("engines/doom3-shaders"));
			doom3 = new Map([...shaders, ...(folder === undefined ? [] : await doom3Files(folder))]);
			return doom3;
		};
		/** The owner's file with `tag`: a WAD or the sound bank. */
		const tagged = async (tag: string, ctx: Context) => {
			const among = (from: GameLibrary | undefined) =>
				[...(from?.wads ?? []), ...(from?.soundfont === undefined ? [] : [from.soundfont])].find(
					(file) => file.tag === tag,
				);
			return among(library) ?? among(await lookAgain(ctx));
		};
		/** What an engine's page asks for beside its own files; `undefined`: it is one of those. */
		const gameAnswer = async (engine: Engine, asked: string, query: URLSearchParams, ctx: Context) => {
			const [folder, name = ""] = asked.split("/");
			if (engine === "uzdoom" && folder === "owned") {
				const file = await tagged(name, ctx);
				return file === undefined ? NOT_FOUND : fileInParts(file.at, FOR_GOOD);
			}
			if (engine === "uzdoom" && folder === "freedoom") {
				if (!isFreedoom(name)) return NOT_FOUND;
				return fileInParts(await freedoomFile(name, runtime.value.cacheDir), FOR_GOOD);
			}
			if (engine === "doom3" && asked === "game/manifest") {
				const files = [...(await listDoom3(ctx)).values()].map(({ path, size, etag }) => ({ path, size, etag }));
				const value = { gameDir: "base", manifestEtag: `"${files.length}"`, files };
				return { kind: "json", value, headers: { ...THREADS, ...NOT_KEPT } } as const;
			}
			if (engine === "doom3" && asked === "game/file") {
				const path = query.get("path") ?? "";
				const file = doom3?.get(path) ?? (await listDoom3(ctx)).get(path);
				// The page keeps them itself, in the browser's own file store.
				return file === undefined ? NOT_FOUND : fileInParts(file.at, NOT_KEPT);
			}
			return undefined;
		};
		const routeOf = (engine: Engine) => {
			const version = ENGINE_VERSIONS[engine];
			return [
				`GET ${PLAY_PATH}/:key/${engine}/${version}/*`,
				{
					// The key decides, not a sign-in (`DoomRoamLibrary`).
					public: true,
					handler: async (
						request: {
							readonly params: Readonly<Record<string, string>>;
							readonly query: URLSearchParams;
							readonly origin: string;
							readonly framer: string | undefined;
						},
						ctx: Context,
					) => {
						const key = await store.key({}, ctx);
						if (!sameKey(request.params.key ?? "", key)) return NOT_FOUND;
						const asked = request.params["*"] ?? "";
						const answer = await gameAnswer(engine, asked, request.query, ctx);
						if (answer !== undefined) return answer;
						const name = siteFile(asked);
						if (name === undefined) return NOT_FOUND;
						const folder = `${request.origin}${PLAY_PATH}/${key}/${engine}/${version}/`;
						return (
							(await engineFile(pluginFile(`engines/${engine}/${name}`), pagePolicy(folder, request.framer))) ??
							NOT_FOUND
						);
					},
				},
			] as const;
		};
		self.contribute(Http, {
			csp: FRAMES,
			wraps: [
				{
					name: "isolate",
					phase: "headers",
					scope: "all",
					wrap: async (request, next) => {
						const answer = await next(request);
						if (!asksIsolation(request.headers.get("cookie"), ISOLATE_COOKIE)) return answer;
						return { ...answer, headers: { ...ISOLATED_PAGE, ...answer.headers } };
					},
				},
			],
			routes: Object.fromEntries([routeOf("uzdoom"), routeOf("doom3")]),
		});
	});
});

/** Where games are looked for while the owner chose no folder: the plugin's own `games`, by its real path. */
async function usualFolder(): Promise<string> {
	const folder = pluginFile("games");
	return realpath(folder).catch(() => folder);
}

/** The folders to look in: the owner's, or the usual one. */
async function foldersOf(chosen: readonly string[]): Promise<readonly string[]> {
	return chosen.length === 0 ? [await usualFolder()] : chosen;
}

function sameKey(given: string, key: string): boolean {
	const [one, other] = [Buffer.from(given), Buffer.from(key)];
	return one.length === other.length && timingSafeEqual(one, other);
}

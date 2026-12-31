// UZDoom's saved games as its page keeps them in this browser (Emscripten's IDBFS: a database named as the folder, a row
// per file and folder, keyed by path). It keeps each edition of a game apart; Doom's go on in The Ultimate Doom, whose
// levels are the same, so they can be copied there. Only while no game runs: a running one writes back what it knows.

import { zipOf } from "./zip.ts";

const DATABASE = "/home/web_user/.config";
const STORE = "FILE_DATA";
const SAVES = `${DATABASE}/uzdoom/savegames`;
/** The folder of the three-episode Doom's. */
const DOOM = "doom.id.doom1.registered";
/** Which saves were copied, by path and time, so one deleted there since isn't offered again. */
const BROUGHT = "ankit.doom-roam.brought-saves";

type Row = { readonly timestamp: Date; readonly mode: number; readonly contents?: Uint8Array };

/** How many of Doom's saves weren't copied to `edition` yet. */
export async function savesToBring(edition: string): Promise<number> {
	const database = await opened();
	if (database === undefined) return 0;
	try {
		return (await waiting(database.transaction(STORE).objectStore(STORE), edition)).length;
	} finally {
		database.close();
	}
}

/** Copies them; one whose name is taken there gets `doom-` before it. */
export async function bringSaves(edition: string): Promise<void> {
	const database = await opened();
	if (database === undefined) return;
	try {
		const change = database.transaction(STORE, "readwrite");
		const rows = change.objectStore(STORE);
		const paths = await waiting(rows, edition);
		const taken = new Set(await answered(rows.getAllKeys()));
		const folder = `${SAVES}/${edition}`;
		if (!taken.has(folder)) rows.put(await answered(rows.get(`${SAVES}/${DOOM}`)), folder);
		const brought = new Set(broughtTo(edition));
		for (const path of paths) {
			const row: Row = await answered(rows.get(path));
			const name = path.slice(path.lastIndexOf("/") + 1);
			rows.put(row, taken.has(`${folder}/${name}`) ? `${folder}/doom-${name}` : `${folder}/${name}`);
			brought.add(markOf(path, row));
		}
		await new Promise<void>((done, failed) => {
			change.oncomplete = () => done();
			change.onabort = () => failed(change.error);
		});
		localStorage.setItem(`${BROUGHT}:${edition}`, JSON.stringify([...brought]));
	} finally {
		database.close();
	}
}

/** How many saves this browser keeps, of all games. */
export async function countSaves(): Promise<number> {
	const database = await opened();
	if (database === undefined) return 0;
	try {
		const keys = await answered(database.transaction(STORE).objectStore(STORE).getAllKeys());
		return keys.filter(isSave).length;
	} finally {
		database.close();
	}
}

/** All saves in one zip, a folder per game as UZDoom has them on a computer. */
export async function zipSaves(): Promise<Blob> {
	const database = await opened();
	if (database === undefined) return new Blob([zipOf([])]);
	try {
		const rows = database.transaction(STORE).objectStore(STORE);
		const files = [];
		for (const key of (await answered(rows.getAllKeys())).filter(isSave)) {
			const { timestamp, contents }: Row = await answered(rows.get(key));
			if (contents !== undefined) files.push({ name: String(key).slice(SAVES.length + 1), at: timestamp, contents });
		}
		return new Blob([zipOf(files)], { type: "application/zip" });
	} finally {
		database.close();
	}
}

const isSave = (key: IDBValidKey) => String(key).startsWith(`${SAVES}/`) && String(key).endsWith(".zds");

/** The paths of Doom's saves not copied to `edition` yet. */
async function waiting(rows: IDBObjectStore, edition: string): Promise<readonly string[]> {
	const brought = new Set(broughtTo(edition));
	const found: string[] = [];
	for (const key of await answered(rows.getAllKeys())) {
		const path = String(key);
		if (!path.startsWith(`${SAVES}/${DOOM}/`) || !path.endsWith(".zds")) continue;
		if (!brought.has(markOf(path, await answered(rows.get(key))))) found.push(path);
	}
	return found;
}

const markOf = (path: string, { timestamp }: Row) => `${path}@${timestamp.getTime()}`;

function broughtTo(edition: string): readonly string[] {
	const kept: unknown = JSON.parse(localStorage.getItem(`${BROUGHT}:${edition}`) ?? "[]");
	return Array.isArray(kept) ? kept.map(String) : [];
}

/** The database; none before UZDoom made it, and then none is made here. */
function opened(): Promise<IDBDatabase | undefined> {
	return new Promise((done) => {
		const asked = indexedDB.open(DATABASE);
		asked.onupgradeneeded = () => asked.transaction?.abort();
		asked.onerror = () => done(undefined);
		asked.onsuccess = () => {
			if (asked.result.objectStoreNames.contains(STORE)) return done(asked.result);
			asked.result.close();
			done(undefined);
		};
	});
}

function answered<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((done, failed) => {
		request.onsuccess = () => done(request.result);
		request.onerror = () => failed(request.error);
	});
}

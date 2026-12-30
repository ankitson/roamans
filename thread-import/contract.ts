// The import as an owner's page starts and follows it. The bundle's folder is on the server's own machine.

import {
	arr,
	bool,
	int,
	method,
	nul,
	obj,
	opt,
	type PersonId,
	Server,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { threadImportPlugin } from "./plugin.ts";

const count = () => int({ min: 0 });

export const CountsShape = obj({
	user: count(),
	assistant: count(),
	texts: count(),
	thinking: count(),
	calls: count(),
	results: count(),
	images: count(),
	summaries: count(),
	notices: count(),
});

/** What a bundle would do, or what an import did. */
export const Tally = obj({
	threads: count(),
	/** Imported by an earlier run: left alone. */
	known: count(),
	/** Those that go to the Archive. */
	archived: count(),
	/** Projects that would be made, by name. */
	newProjects: arr(str()),
	counts: CountsShape,
	failures: arr(obj({ file: str(), reason: str() })),
});
export type Tally = Static<typeof Tally>;

export const ImportOptions = obj({
	/** A full path of a folder with a bundle's `.json` files. */
	folder: str({ min: 1, max: 4000 }),
	/** Whether threads that were settled in their app go to the Archive, as archived ones do. */
	archiveSettled: bool(),
});
export type ImportOptions = Static<typeof ImportOptions>;

/** Who imports: the person the messages of the threads' own person are by. */
const By = obj({ person: str<PersonId>({ min: 1 }), name: str() });

export const Job = obj({ folder: str({ min: 1, max: 4000 }), archiveSettled: bool(), by: By });
export type Job = Static<typeof Job>;

/** The import that runs, or the last one that ended since the server started. */
export const ImportState = obj({
	running: bool(),
	done: count(),
	total: count(),
	result: opt(Tally),
	/** Why the whole import stopped. */
	error: opt(str()),
});
export type ImportState = Static<typeof ImportState>;

export const ThreadImport = threadImportPlugin.remote("import", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ by: union([By, nul()]) }),
	state: { progress: ImportState },
	methods: {
		/** Reads the bundle and says what an import would do. Writes nothing. */
		check: method(ImportOptions, Tally),
		/** Starts the import, which goes on by itself, also after a restart of the server. */
		start: method(ImportOptions),
	},
});

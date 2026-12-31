// Makes a bundle of T3 Code's threads (`node t3-thread-import/export-t3.ts --help`): one file per thread, for the import
// in Settings. Without `--out` it writes nothing and only reports what it would. It never prints a thread's words.

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { type Counts, countThread, noCounts } from "./format.ts";
import { T3Reader } from "./read-t3.ts";

const USAGE = `node t3-thread-import/export-t3.ts --db <copy of statev2.sqlite> [options]

  --out <folder>          write the bundle there (left out: a dry run)
  --attachments <folder>  T3's attachments folder
  --pi <folder>           a folder of Pi sessions, such as ~/.pi/agent/sessions (repeatable)
  --claude <folder>       a folder of Claude Code projects, such as ~/.claude/projects (repeatable)
  --skip-project <title>  leave a project's threads out (repeatable)
  --thread <id>           only threads whose id ends so (repeatable)
  --json                  every thread's counts as JSON lines

Copy the database first, with sqlite's backup: sqlite3 statev2.sqlite ".backup copy.sqlite"`;

const { values } = parseArgs({
	options: {
		db: { type: "string" },
		out: { type: "string" },
		attachments: { type: "string" },
		pi: { type: "string", multiple: true },
		claude: { type: "string", multiple: true },
		"skip-project": { type: "string", multiple: true },
		thread: { type: "string", multiple: true },
		json: { type: "boolean" },
		help: { type: "boolean" },
	},
});
if (values.help || values.db === undefined) {
	console.log(USAGE);
	process.exit(values.help ? 0 : 1);
}

const reader = await T3Reader.open({
	database: values.db,
	...(values.attachments === undefined ? {} : { attachments: values.attachments }),
	piSessions: values.pi ?? [],
	claudeSessions: values.claude ?? [],
});
const skipped = new Set(values["skip-project"]);
const wanted = reader
	.threads()
	.filter(({ project }) => !skipped.has(project))
	.filter(({ id }) => values.thread === undefined || values.thread.some((end) => id.endsWith(end)));
if (values.out !== undefined) await mkdir(values.out, { recursive: true, mode: 0o700 });

const total = noCounts();
const states: Record<string, number> = {};
const leftOut: Record<string, number> = {};
let failed = 0;
for (const [index, { id }] of wanted.entries()) {
	try {
		const thread = await reader.read(id);
		const counts = countThread(thread.messages);
		for (const key of Object.keys(total) as (keyof Counts)[]) total[key] += counts[key];
		states[thread.state] = (states[thread.state] ?? 0) + 1;
		for (const [kind, count] of Object.entries(thread.leftOut)) leftOut[kind] = (leftOut[kind] ?? 0) + count;
		if (values.json) console.log(JSON.stringify({ id, state: thread.state, ...counts }));
		if (values.out !== undefined)
			await writeFile(join(values.out, `${String(index).padStart(4, "0")}.json`), JSON.stringify(thread), {
				mode: 0o600,
			});
	} catch (error) {
		failed++;
		console.error(`${id}: ${error instanceof Error ? error.message : "failed"}`);
	}
}
reader.close();
console.log(JSON.stringify({ threads: wanted.length - failed, failed, states, total, leftOut }, null, 2));
if (values.out === undefined) console.log("Dry run: nothing written. Add --out <folder> to write the bundle.");
if (failed > 0) process.exitCode = 1;

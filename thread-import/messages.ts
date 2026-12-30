// The texts of the import's row, its sheet and the notices in imported transcripts.

import { threadImportPlugin } from "./plugin.ts";

export const messages = threadImportPlugin.messages({
	en: {
		name: "Import conversations",
		line: "Conversations from T3 Code, Pi or Claude Code",
		note: "Each thread of the bundle becomes a session with its full history. No model runs, and threads imported before are left alone.",
		folder: "Bundle's folder on this Pi's machine",
		archiveSettled: "Archive settled threads",
		check: "Check",
		start: "Import",
		running: (done: number, total: number) => `Importing ${done} of ${total}…`,
		found: (fresh: number, known: number) => `${fresh} to import, ${known} imported before`,
		imported: (fresh: number, known: number) => `${fresh} imported, ${known} imported before`,
		archived: (count: number) => `${count} go to the Archive`,
		projects: (names: string) => `New projects: ${names}`,
		counts: (messages: number, calls: number, images: number) =>
			`${messages} messages, ${calls} tool calls, ${images} images`,
		failed: (count: number, first: string) => `${count} failed, the first: ${first}`,
	},
	de: {
		name: "Unterhaltungen importieren",
		line: "Unterhaltungen aus T3 Code, Pi oder Claude Code",
		note: "Jede Unterhaltung wird eine Sitzung mit ihrem ganzen Verlauf. Kein Modell läuft, schon importierte bleiben, wie sie sind.",
		folder: "Ordner auf dem Rechner dieses Pi",
		archiveSettled: "Erledigte archivieren",
		check: "Prüfen",
		start: "Importieren",
		running: (done: number, total: number) => `${done} von ${total} importiert…`,
		found: (fresh: number, known: number) => `${fresh} zu importieren, ${known} schon importiert`,
		imported: (fresh: number, known: number) => `${fresh} importiert, ${known} schon vorher`,
		archived: (count: number) => `${count} kommen ins Archiv`,
		projects: (names: string) => `Neue Projekte: ${names}`,
		counts: (messages: number, calls: number, images: number) =>
			`${messages} Nachrichten, ${calls} Werkzeugaufrufe, ${images} Bilder`,
		failed: (count: number, first: string) => `${count} fehlgeschlagen, zuerst: ${first}`,
	},
});

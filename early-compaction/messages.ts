// The texts of the switch and of the limit's setting.

import { earlyCompactionPlugin } from "./plugin.ts";

export const messages = earlyCompactionPlugin.messages({
	en: {
		name: "Auto-compaction",
		on: "Auto-compaction is on",
		due: "Auto-compaction is on: compacts on the next turn",
		off: "Auto-compaction is off: requests fail once the context is full",
		limit: "Auto-compaction limit",
		limitLine: "Context size that triggers compaction",
		limitNote:
			"For every session on this Pi. The summary is started in the background about 33K tokens earlier. Models with a small context window compact sooner.",
		tokens: "Tokens",
		save: "Save",
		useDefault: (limit: string) => `Use the default (${limit})`,
		notLimit: (min: string, max: string) => `Enter a size from ${min} to ${max}, such as 200K`,
	},
	de: {
		name: "Automatische Komprimierung",
		on: "Automatische Komprimierung ist an",
		due: "Automatische Komprimierung ist an: Der nächste Schritt komprimiert",
		off: "Automatische Komprimierung ist aus: Ist der Kontext voll, schlagen Anfragen fehl",
		limit: "Grenze der automatischen Komprimierung",
		limitLine: "Kontextgröße, ab der komprimiert wird",
		limitNote:
			"Für jede Sitzung auf diesem Pi. Die Zusammenfassung beginnt etwa 33K Token früher im Hintergrund. Modelle mit kleinem Kontextfenster komprimieren früher.",
		tokens: "Token",
		save: "Speichern",
		useDefault: (limit: string) => `Standard verwenden (${limit})`,
		notLimit: (min: string, max: string) => `Gib eine Größe von ${min} bis ${max} ein, zum Beispiel 200K`,
	},
});

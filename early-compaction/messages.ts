// The switch's texts.

import { earlyCompactionPlugin } from "./plugin.ts";

export const messages = earlyCompactionPlugin.messages({
	en: {
		name: "Auto-compaction",
		on: "Auto-compaction is on",
		due: "Auto-compaction is on: compacts on the next turn",
		off: "Auto-compaction is off: requests fail once the context is full",
	},
	de: {
		name: "Automatische Komprimierung",
		on: "Automatische Komprimierung ist an",
		due: "Automatische Komprimierung ist an: Der nächste Schritt komprimiert",
		off: "Automatische Komprimierung ist aus: Ist der Kontext voll, schlagen Anfragen fehl",
	},
});

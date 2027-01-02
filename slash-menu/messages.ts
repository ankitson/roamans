// The texts of the `/` list's tools.

import { slashMenuPlugin } from "./plugin.ts";

export const messages = slashMenuPlugin.messages({
	en: {
		tools: "Tools",
		use: (tool: string) => `Use \`${tool}\` `,
	},
	de: {
		tools: "Werkzeuge",
		use: (tool: string) => `Nutze \`${tool}\` `,
	},
});

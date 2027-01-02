// The texts of the composer's button, the command and the command menu's page.

import { sideChatPlugin } from "./plugin.ts";

export const messages = sideChatPlugin.messages({
	en: {
		title: "Side chat",
		tooltip: "Open forked side chat (btw)",
		slashHint: "Fork a side chat (optional prompt)",
		openFor: (question: string) => `Side chat: ${question}`,
		placeholder: "Question (optional)",
		open: "Open side chat",
		orAsk: "or type a question first",
		btw: "By the way",
		fork: "Fork chat",
	},
	de: {
		title: "Nebenchat",
		tooltip: "Abgezweigten Nebenchat öffnen (btw)",
		slashHint: "Nebenchat abzweigen (optionale Frage)",
		openFor: (question: string) => `Nebenchat: ${question}`,
		placeholder: "Frage (optional)",
		open: "Nebenchat öffnen",
		orAsk: "oder erst eine Frage eingeben",
		btw: "Übrigens",
		fork: "Chat abzweigen",
	},
});

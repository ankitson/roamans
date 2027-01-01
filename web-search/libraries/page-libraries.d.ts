import type { DefuddleClass } from "defuddle/node";
import type Turndown from "turndown";

export const Defuddle: typeof DefuddleClass;
export function parseHTML(html: string): { readonly document: Document };
export const TurndownService: typeof Turndown;

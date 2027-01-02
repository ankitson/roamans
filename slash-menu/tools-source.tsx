// The `/` list's tools: asked of the session's worker once per opened list, matched on the page as the person types.

import { withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import { useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { TextSourceProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useMemo, useState } from "react";
import { SessionTools, type ToolRow } from "./contract.ts";
import { messages } from "./messages.ts";
import { matchingTools } from "./tool-matches.ts";

/**
 * How long the tools wait behind the list's other groups. Groups stand in the order of their plugins' names, which puts
 * these first, but one that answers late joins below: so Enter still picks `/compact`, a template or a skill first.
 */
const BEHIND_OTHERS_MS = 10;

const NO_READ = [] as const;

/** The tools matching the query; nothing outside a session, where no agent has any yet. */
export function ToolsSource({ query, where, report }: TextSourceProps) {
	const { t } = useMessages(messages);
	const tools = useTools(where);
	useEffect(() => {
		if (tools.kind === "failed") return report({ query, items: [], done: true, error: tools.error });
		report({ query, items: [], done: false });
		if (tools.kind === "loading") return;
		const timer = setTimeout(() => {
			const items = matchingTools(tools.rows, query).map(({ tool: { kind, name, about }, score }) => ({
				key: `${kind}:${name}`,
				label: name,
				hint: about,
				score,
				insert: t("use", name),
			}));
			report({ query, items, done: true });
		}, BEHIND_OTHERS_MS);
		return () => clearTimeout(timer);
	}, [tools, query, report, t]);
	return null;
}

type Tools =
	| { readonly kind: "loading" }
	| { readonly kind: "failed"; readonly error: string }
	| { readonly kind: "ready"; readonly rows: readonly ToolRow[] };

const LOADING: Tools = { kind: "loading" };
const NONE: Tools = { kind: "ready", rows: [] };

/** The tools of the conversation the composer writes to; none for a reader who may not see them. */
function useTools({ session, conversation }: MentionWhere): Tools {
	const nowhere = session === undefined || conversation === undefined;
	const hold = useHeld(SessionTools, nowhere ? undefined : { session, conversation }, NO_READ);
	const read = hold.kind === "ready" ? hold.held.can.read : undefined;
	const refused = hold.kind === "failed" ? hold.error : undefined;
	const none = nowhere || hold.kind === "unavailable";
	const [answer, setAnswer] = useState(LOADING);
	const { overlap } = useAction();
	useEffect(() => {
		if (read === undefined) return;
		const abort = new AbortController();
		void overlap((ctx) => read.list({}, withAbortSignal(abort.signal, ctx))).then((result) => {
			if (abort.signal.aborted) return;
			setAnswer(result.kind === "done" ? { kind: "ready", rows: result.value } : result);
		});
		return () => abort.abort();
	}, [read, overlap]);
	return useMemo(() => {
		if (none) return NONE;
		return refused === undefined ? answer : { kind: "failed", error: refused };
	}, [none, refused, answer]);
}

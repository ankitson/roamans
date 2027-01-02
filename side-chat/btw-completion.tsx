// `/btw` (and `/side`) in the composer's `/` list, below `/compact` and prompt templates on a bare `/`.

import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { TextItem, TextSourceProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import { SideChat } from "./contract.ts";
import { messages } from "./messages.ts";

const NO_READ = [] as const;

/**
 * Delay on a bare `/` so Pi Roam's `/compact` and prompt templates answer first and stay at the top (plugin order puts
 * `ankit.*` before `pi.*`). With a typed query (`/btw`, `/side`) we answer immediately.
 */
const BEHIND_OTHERS_MS = 10;

export function SideChatSlashSource({ query, where, report }: TextSourceProps) {
	const { t } = useMessages(messages);
	const { session, conversation } = where;
	const params = session === undefined || conversation === undefined ? undefined : { session };
	const hold = useHeld(SideChat, params, NO_READ);
	const known = params === undefined || hold.kind !== "loading";
	const may = hold.kind === "ready" && hold.held.can.send !== undefined;
	const hint = t("slashHint");

	useEffect(() => {
		const publish = () => {
			if (!may) {
				report({ query, items: [], done: known });
				return;
			}
			const items: TextItem[] = [];
			const btwScore = rankLabel(query, "btw");
			if (btwScore > 0) items.push({ key: "btw", label: "btw", hint, score: btwScore, insert: "/btw " });
			if (query !== "") {
				const sideScore = rankLabel(query, "side");
				if (sideScore > 0) items.push({ key: "side", label: "side", hint, score: sideScore, insert: "/side " });
			}
			report({ query, items, done: known });
		};
		if (query === "" && may && known) {
			report({ query, items: [], done: false });
			const timer = setTimeout(publish, BEHIND_OTHERS_MS);
			return () => clearTimeout(timer);
		}
		publish();
		return undefined;
	}, [query, report, may, known, hint]);

	return null;
}

// This Pi's compaction limit in its Settings, under This Pi (owners only): a row with the limit, and the sheet it opens.

import { Button } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	CompressIcon,
	ErrorLine,
	InputRow,
	RowList,
	RowSheet,
	useAction,
	useHeld,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { COMPACT_AT_TOKENS, MAX_LIMIT_TOKENS, MIN_LIMIT_TOKENS } from "./compaction-limits.ts";
import { CompactionLimit } from "./contract.ts";
import { limitText, parseLimit } from "./limit-text.ts";
import { messages } from "./messages.ts";

const PARAMS = {} as const;
const LIMIT = ["tokens"] as const;

/** This Pi's limit; `undefined` until it is read. */
export function useCompactionLimit() {
	const hold = useHeld(CompactionLimit, PARAMS, LIMIT);
	return hold.kind === "ready" ? hold.held : undefined;
}

/** The row under This Pi. */
export function LimitSettingRow() {
	const { t } = useMessages(messages);
	const held = useCompactionLimit();
	const [open, setOpen] = useState(false);
	if (held === undefined) return null;
	const { tokens } = held.data;
	return (
		<>
			<ValueRow
				data={{ "data-compaction-limit": String(tokens) }}
				Icon={CompressIcon}
				label={t("limit")}
				onChoose={() => setOpen(true)}
				value={limitText(tokens)}
			/>
			{open ? (
				<LimitSheet
					onClose={() => setOpen(false)}
					set={(next, ctx) => held.plain.set({ tokens: next }, ctx)}
					tokens={tokens}
				/>
			) : null}
		</>
	);
}

/** The sheet with the limit's field. A refused text says what is allowed; what the server refuses, its own words. */
function LimitSheet({
	tokens,
	set,
	onClose,
}: {
	readonly tokens: number;
	readonly set: (tokens: number | null, ctx: Context) => Promise<unknown>;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const [text, setText] = useState(limitText(tokens));
	const [refused, setRefused] = useState(false);
	const action = useAction();
	const save = async (next: number | null | undefined, close: () => void) => {
		if (action.pending) return;
		setRefused(next === undefined);
		if (next === undefined) return;
		const result = await action.run((ctx) => set(next, ctx));
		if (result.kind === "done") close();
	};
	return (
		<RowSheet
			data={{ "data-compaction-limit-sheet": "" }}
			Icon={CompressIcon}
			line={t("limitLine")}
			note={t("limitNote")}
			onClose={onClose}
			title={t("limit")}
		>
			{({ close }) => (
				<>
					<RowList>
						<InputRow
							data={{ "data-compaction-limit-field": "" }}
							end={
								<Button
									data-compaction-limit-save=""
									onClick={() => void save(parseLimit(text), close)}
									pending={action.pending}
								>
									{t("save")}
								</Button>
							}
							label={t("tokens")}
							onChange={(next) => {
								setText(next);
								setRefused(false);
							}}
							onSubmit={() => void save(parseLimit(text), close)}
							placeholder={limitText(COMPACT_AT_TOKENS)}
							value={text}
						/>
						{tokens === COMPACT_AT_TOKENS ? null : (
							<ActionRow
								data={{ "data-compaction-limit-default": "" }}
								disabled={action.pending}
								label={t("useDefault", limitText(COMPACT_AT_TOKENS))}
								onChoose={() => void save(null, close)}
							/>
						)}
					</RowList>
					<ErrorLine
						text={
							refused ? t("notLimit", limitText(MIN_LIMIT_TOKENS), limitText(MAX_LIMIT_TOKENS)) : action.error
						}
					/>
				</>
			)}
		</RowSheet>
	);
}

// This Pi's defaults for long conversations in its Settings, under This Pi (owners only): a row with the mode and the
// limit, and the sheet it opens.

import {
	CompressIcon,
	ErrorLine,
	MoveUpIcon,
	RowSheet,
	useAction,
	useHeld,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { COMPACT_AT_TOKENS } from "./compaction-limits.ts";
import { LimitFields, type ModeChoice, ModeRows } from "./context-fields.tsx";
import type { ContextMode } from "./context-settings.ts";
import { CompactionLimit } from "./contract.ts";
import { limitText } from "./limit-text.ts";
import { messages } from "./messages.ts";

const PARAMS = {} as const;
const DEFAULTS = ["tokens", "mode", "handoffInstructions"] as const;

/** This Pi's defaults and what changes them; `undefined` until they are read. */
export function useContextDefaults() {
	const hold = useHeld(CompactionLimit, PARAMS, DEFAULTS);
	if (hold.kind !== "ready") return undefined;
	const { data, plain } = hold.held;
	const { tokens, mode, handoffInstructions } = data;
	return { tokens, mode, handoffInstructions, set: plain.set };
}

/** The row under This Pi. */
export function DefaultsSettingRow() {
	const { t } = useMessages(messages);
	const defaults = useContextDefaults();
	const [open, setOpen] = useState(false);
	if (defaults === undefined) return null;
	const { tokens, mode } = defaults;
	return (
		<>
			<ValueRow
				data={{ "data-compaction-limit": String(tokens), "data-compaction-mode": mode }}
				Icon={mode === "handoff" ? MoveUpIcon : CompressIcon}
				label={t("title")}
				onChoose={() => setOpen(true)}
				value={t(mode === "handoff" ? "handsOffAt" : "compactsAt", limitText(tokens))}
			/>
			{open ? <DefaultsSheet defaults={defaults} onClose={() => setOpen(false)} /> : null}
		</>
	);
}

function DefaultsSheet({
	defaults,
	onClose,
}: {
	readonly defaults: NonNullable<ReturnType<typeof useContextDefaults>>;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	const { tokens, mode, handoffInstructions } = defaults;
	const choices: readonly ModeChoice<ContextMode>[] = [
		{ value: "compact", name: t("compact"), description: t("compactLine") },
		{ value: "handoff", name: t("handoff"), description: t("handoffLine") },
	];
	return (
		<RowSheet
			data={{ "data-compaction-limit-sheet": "" }}
			Icon={mode === "handoff" ? MoveUpIcon : CompressIcon}
			line={t("defaultsLine")}
			note={t(mode === "handoff" ? "handoffNote" : "compactNote")}
			onClose={onClose}
			title={t("title")}
		>
			{({ close }) => (
				<>
					<ModeRows
						choices={choices}
						current={mode}
						disabled={action.pending}
						onChoose={(next) => void action.run((ctx) => defaults.set({ mode: next }, ctx))}
					/>
					<ErrorLine text={action.error} />
					<LimitFields
						defaultInstructions=""
						defaultTokens={COMPACT_AT_TOKENS}
						handoff={mode === "handoff"}
						instructions={handoffInstructions}
						onSaved={close}
						save={(change, ctx) => defaults.set(change, ctx)}
						tokens={tokens}
					/>
				</>
			)}
		</RowSheet>
	);
}

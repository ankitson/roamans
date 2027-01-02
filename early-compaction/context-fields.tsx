// What this Pi's defaults (a sheet) and a conversation's own settings (a popover) are made of: the modes as rows that
// apply at once, and the limit with the handoff note's instructions, saved together.

import { Button, Field, TextArea } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	CheckIcon,
	ChoiceRow,
	ErrorLine,
	InputRow,
	RowList,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { MAX_LIMIT_TOKENS, MIN_LIMIT_TOKENS } from "./compaction-limits.ts";
import styles from "./context-fields.module.css";
import { MAX_INSTRUCTIONS_CHARS } from "./contract.ts";
import { limitText, parseLimit } from "./limit-text.ts";
import { messages } from "./messages.ts";

export type ModeChoice<V extends string> = {
	readonly value: V;
	readonly name: string;
	readonly description?: string;
};

/** One row per mode, the `current` one checked. */
export function ModeRows<V extends string>(props: {
	readonly choices: readonly ModeChoice<V>[];
	readonly current: V;
	readonly disabled: boolean;
	readonly onChoose: (value: V) => void;
}) {
	return (
		<RowList data={{ "data-context-modes": "" }}>
			{props.choices.map(({ value, name, description }) => (
				<ChoiceRow
					current={value === props.current}
					data={{ "data-context-mode": value }}
					description={description}
					disabled={props.disabled}
					end={value === props.current ? <CheckIcon /> : undefined}
					Icon={undefined}
					key={value}
					name={name}
					onChoose={() => props.onChoose(value)}
				/>
			))}
		</RowList>
	);
}

/** A change of the fields; `null` goes back to the default. */
export type FieldsChange = { readonly tokens?: number | null; readonly handoffInstructions?: string | null };

/**
 * The limit's field, the instructions' while the mode is a handoff, and their Save. An empty field is the default, which
 * it shows as its placeholder. A refused limit says what is allowed; what the server refuses, its own words.
 */
export function LimitFields(props: {
	/** The limit set, and the one without it. */
	readonly tokens: number | null;
	readonly defaultTokens: number;
	readonly instructions: string;
	readonly defaultInstructions: string;
	readonly handoff: boolean;
	readonly save: (change: FieldsChange, ctx: Context) => Promise<unknown>;
	readonly onSaved: () => void;
}) {
	const { t } = useMessages(messages);
	const { tokens, defaultTokens, handoff } = props;
	const [opened] = useState(tokens === null ? "" : limitText(tokens));
	const [limit, setLimit] = useState(opened);
	const [instructions, setInstructions] = useState(props.instructions);
	const [refused, setRefused] = useState(false);
	const action = useAction();
	const changed = limit.trim() !== opened || (handoff && instructions.trim() !== props.instructions);
	const save = async (change: FieldsChange) => {
		const result = await action.run((ctx) => props.save(change, ctx));
		if (result.kind === "done") props.onSaved();
	};
	const submit = () => {
		if (action.pending || !changed) return;
		const next = limit.trim() === "" ? null : parseLimit(limit);
		setRefused(next === undefined);
		if (next === undefined) return;
		void save({ tokens: next, ...(handoff ? { handoffInstructions: instructions.trim() || null } : {}) });
	};
	return (
		<>
			<RowList>
				<InputRow
					data={{ "data-compaction-limit-field": "" }}
					label={t("limitTokens")}
					onChange={(next) => {
						setLimit(next);
						setRefused(false);
					}}
					onSubmit={submit}
					placeholder={limitText(defaultTokens)}
					value={limit}
				/>
				{tokens === null || tokens === defaultTokens ? null : (
					<ActionRow
						data={{ "data-compaction-limit-default": "" }}
						disabled={action.pending}
						label={t("useDefault", limitText(defaultTokens))}
						onChoose={() => void save({ tokens: null })}
					/>
				)}
			</RowList>
			{handoff ? (
				<div className={styles.field}>
					<Field.Root>
						<Field.Label>{t("instructions")}</Field.Label>
						<TextArea
							data-handoff-instructions=""
							maxLength={MAX_INSTRUCTIONS_CHARS}
							onValueChange={(value: string) => setInstructions(value)}
							placeholder={props.defaultInstructions || t("instructionsExample")}
							readOnly={action.pending}
							rows={3}
							value={instructions}
						/>
					</Field.Root>
				</div>
			) : null}
			<ErrorLine
				text={refused ? t("notLimit", limitText(MIN_LIMIT_TOKENS), limitText(MAX_LIMIT_TOKENS)) : action.error}
			/>
			<div className={styles.save}>
				<Button data-compaction-limit-save="" disabled={!changed} onClick={submit} pending={action.pending}>
					{t("save")}
				</Button>
			</div>
		</>
	);
}

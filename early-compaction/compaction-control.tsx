// The composer's control of what a conversation does once its context is long, after the context's figures: an icon that
// shows the mode and whether it is due, and the sheet it opens. It shows what is stored and the conversation's context,
// so every page and every other way to change them agree.

import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import {
	type ConversationView,
	ErrorLine,
	MoveUpIcon,
	RowSheet,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { startTransition, useMemo, useOptimistic, useState } from "react";
import styles from "./compaction-control.module.css";
import {
	type ConversationModel,
	compactionState,
	contextTokensOf,
	shownPlan,
	withCompaction,
} from "./compaction-state.ts";
import { LimitFields, ModeRows } from "./context-fields.tsx";
import { type ConversationOverrides, NO_OVERRIDES, resolveSettings } from "./context-settings.ts";
import { ConversationHandoffs } from "./contract.ts";
import { useContextDefaults } from "./defaults-setting.tsx";
import { limitText } from "./limit-text.ts";
import { messages } from "./messages.ts";

const SETTINGS = ["settings"] as const;
const CONVERSATIONS = ["conversations"] as const;
const MODEL = ["model"] as const;
const VIEW = ["view"] as const;

/** What the sheet's rows choose: a mode of the conversation's own, or its compaction switched off. */
type Choice = ConversationOverrides["mode"] | "off";

/** The composer's part: nothing outside a session's conversation. */
export function CompactionControl({ where: { session, conversation } }: ComposerButtonProps) {
	if (session === undefined || conversation === undefined) return null;
	return <Control conversation={conversation} key={conversation} session={session} />;
}

function Control({ session, conversation }: { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const agent = useSessionAgent(session, SETTINGS);
	const held = agent.kind === "ready" ? agent.held : undefined;
	const configure = held?.can.configure;
	const settings = held?.data.settings;
	const handoffs = useHeld(ConversationHandoffs, { session }, CONVERSATIONS);
	const stored = handoffs.kind === "ready" ? handoffs.held : undefined;
	const defaults = useContextDefaults();
	const saved = {
		compaction: settings?.rows.find((row) => row.conversation === conversation)?.compaction ?? null,
		overrides: stored?.data.conversations.find((row) => row.conversation === conversation) ?? NO_OVERRIDES,
	};
	// A choice shows at once, and goes back if the server refuses it.
	const [{ compaction, overrides }, guess] = useOptimistic(saved);
	const model = useConversationModel(session, conversation);
	const context = useContextTokens(session, conversation);
	const action = useAction(configure);
	if (settings === undefined) return null;
	const now = defaults && stored && resolveSettings(defaults, overrides);
	const mode = now?.mode ?? "compact";
	const state = compactionState(compaction, model, context, now?.tokens, mode);
	const plan = shownPlan(compaction, model, { mode, tokens: now?.tokens ?? Number.POSITIVE_INFINITY });
	// A window too small for a handoff is compacted.
	const handsOff = plan.kind === "off" ? mode === "handoff" : plan.kind === "handoff";
	const text = t(state === "off" ? "off" : handsOff ? (state === "due" ? "handoffDue" : "handoffOn") : state);
	const choose = (choice: Choice) => {
		if (configure === undefined || stored === undefined) return;
		const on = choice !== "off";
		const next = {
			compaction: on === (state !== "off") ? compaction : withCompaction(compaction, on),
			overrides: on ? { ...overrides, mode: choice } : overrides,
		};
		startTransition(async () => {
			guess(next);
			await action.run(async (ctx) => {
				if (on) await stored.plain.set({ conversation, mode: choice }, ctx);
				if (next.compaction !== compaction)
					await configure.setCompaction({ conversation, compaction: next.compaction }, ctx);
			});
		});
	};
	return (
		<span className={styles.place} data-compaction={state} data-compaction-mode={handsOff ? "handoff" : "compact"}>
			<Tooltip.Root>
				<Tooltip.Trigger
					render={
						<IconButton
							aria-disabled={configure === undefined || undefined}
							aria-haspopup="dialog"
							aria-label={text}
							className={styles.control}
							hierarchy="tertiary"
							onClick={() => setOpen(configure !== undefined)}
						/>
					}
				>
					{handsOff ? <MoveUpIcon /> : <InwardArrowsIcon />}
				</Tooltip.Trigger>
				<Tooltip.Portal>
					<Tooltip.Positioner side="top">
						<Tooltip.Popup>{text}</Tooltip.Popup>
					</Tooltip.Positioner>
				</Tooltip.Portal>
			</Tooltip.Root>
			{open && configure !== undefined && stored !== undefined && defaults !== undefined ? (
				<RowSheet
					data={{ "data-compaction-sheet": "" }}
					Icon={handsOff ? MoveUpIcon : InwardArrowsIcon}
					line={t("conversationLine")}
					note={state === "off" ? undefined : t(handsOff ? "handoffNote" : "compactNote")}
					onClose={() => setOpen(false)}
					title={t("title")}
				>
					{({ close }) => (
						<>
							<ModeRows<Choice>
								choices={[
									{
										value: "inherit",
										name: t("inherit"),
										description: t("inheritLine", t(defaults.mode), limitText(defaults.tokens)),
									},
									{ value: "compact", name: t("compact"), description: t("compactLine") },
									{ value: "handoff", name: t("handoff"), description: t("handoffLine") },
									{ value: "off", name: t("turnedOff"), description: t("offLine") },
								]}
								current={state === "off" ? "off" : overrides.mode}
								disabled={action.pending}
								onChoose={choose}
							/>
							<ErrorLine text={action.error} />
							{state === "off" ? null : (
								<LimitFields
									defaultInstructions={defaults.handoffInstructions}
									defaultTokens={defaults.tokens}
									handoff={mode === "handoff"}
									instructions={overrides.handoffInstructions ?? ""}
									onSaved={close}
									save={(change, ctx) => stored.plain.set({ conversation, ...change }, ctx)}
									tokens={overrides.tokens}
								/>
							)}
						</>
					)}
				</RowSheet>
			) : null}
		</span>
	);
}

/** The conversation's model with its window; `undefined` while it loads, and for a model no longer offered. */
function useConversationModel(session: SessionId, conversation: ConversationKey): ConversationModel | undefined {
	const hold = useHeld(ConversationChoice, { session, conversation }, MODEL);
	const choice = hold.kind === "ready" ? hold.held.data.model : undefined;
	const offered = useSessionModels(session, "own");
	if (choice == null || offered.kind !== "ready") return undefined;
	const provider = offered.rows.find((row) => row.provider === choice.provider);
	const info = provider?.models.find(({ model }) => model === choice.model);
	return info && { key: `${choice.provider}/${choice.model}`, contextWindow: info.contextWindow };
}

/** The conversation's context as its committed transcript tells it. */
function useContextTokens(session: SessionId, conversation: ConversationKey): number | undefined {
	const hold = useHeld(AgentConversation, { session, conversation }, VIEW);
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	const entries = data && "view" in data ? (data.view as ConversationView | null)?.entries : undefined;
	return useMemo(() => entries && contextTokensOf(entries), [entries]);
}

/**
 * Two diagonal arrows pointing inwards, T3 Code's sign for compaction: Google Material Symbols' "close fullscreen"
 * (Apache-2.0), drawn as Elanor's icons are. Elanor has it too, in a package plugins can't import.
 */
function InwardArrowsIcon() {
	return (
		<svg aria-hidden="true" fill="currentColor" height="1em" viewBox="0 -960 960 960" width="1em">
			<path d="m147-96-51-51 261-261H192v-72h288v288h-72v-165L147-96Zm333-384v-288h72v165l261-261 51 51-261 261h165v72H480Z" />
		</svg>
	);
}

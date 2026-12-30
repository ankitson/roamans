// The composer's switch of a conversation's auto-compaction, after the context's figures. It shows the conversation's
// stored settings and its context, so every page and every other way to change them agree; a press writes the settings.

import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { type ConversationView, ErrorLine, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { startTransition, useMemo, useOptimistic } from "react";
import { type ConversationModel, compactionState, contextTokensOf, withCompaction } from "./compaction-state.ts";
import styles from "./compaction-toggle.module.css";
import { useCompactionLimit } from "./limit-setting.tsx";
import { messages } from "./messages.ts";

const SETTINGS = ["settings"] as const;
const MODEL = ["model"] as const;
const VIEW = ["view"] as const;

/** The composer's part: nothing outside a session's conversation. */
export function CompactionToggle({ where: { session, conversation } }: ComposerButtonProps) {
	if (session === undefined || conversation === undefined) return null;
	return <Toggle conversation={conversation} key={conversation} session={session} />;
}

function Toggle({ session, conversation }: { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const { t } = useMessages(messages);
	const agent = useSessionAgent(session, SETTINGS);
	const held = agent.kind === "ready" ? agent.held : undefined;
	const configure = held?.can.configure;
	const settings = held?.data.settings;
	const saved = settings?.rows.find((row) => row.conversation === conversation)?.compaction ?? null;
	// A press shows at once, and goes back if the server refuses it.
	const [own, guess] = useOptimistic(saved);
	const model = useConversationModel(session, conversation);
	const context = useContextTokens(session, conversation);
	const limit = useCompactionLimit()?.data.tokens;
	const action = useAction(configure);
	if (settings === undefined) return null;
	const state = compactionState(own, model, context, limit);
	const toggle = () => {
		if (configure === undefined) return;
		const compaction = withCompaction(own, state === "off");
		startTransition(async () => {
			guess(compaction);
			await action.run((ctx) => configure.setCompaction({ conversation, compaction }, ctx));
		});
	};
	return (
		<span className={styles.place} data-compaction={state}>
			<Tooltip.Root>
				<Tooltip.Trigger
					render={
						<IconButton
							aria-disabled={configure === undefined || undefined}
							aria-label={state === "due" ? t("due") : t("name")}
							aria-pressed={state !== "off"}
							className={styles.toggle}
							hierarchy="tertiary"
							onClick={toggle}
						/>
					}
				>
					<InwardArrowsIcon />
				</Tooltip.Trigger>
				<Tooltip.Portal>
					<Tooltip.Positioner side="top">
						<Tooltip.Popup>{t(state)}</Tooltip.Popup>
					</Tooltip.Positioner>
				</Tooltip.Portal>
			</Tooltip.Root>
			<ErrorLine text={action.error} />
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

// The side chat's command, its instant fork button in the composer, and `/btw [prompt]` / `/side [prompt]` submit
// interception inside the composer.

import { Composer, IconButton, Tooltip } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	CallSplitIcon,
	type Command,
	useAction,
	useCommand,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { CommandGroup, CommandItem, useCommandMenuQuery } from "@earendil-works/pi-roam/v1/web/commands";
import {
	type ComposerButtonProps,
	type OpenConversation,
	useOpenConversation,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useRef, useState } from "react";
import { parseBtwCommand } from "./btw-command.ts";
import { SideChat } from "./contract.ts";
import { messages } from "./messages.ts";
import { sideChatPlugin } from "./plugin.ts";
import styles from "./side-chat-button.module.css";

/** Side chat: asks for the question in ⌘K (or opens via Cmd+Shift+S), then opens the fork's tab. */
export const OpenSideChat: Command = {
	id: sideChatPlugin.id("open"),
	title: messages.message("title"),
	searchTerms: [messages.message("btw"), messages.message("fork")],
	icon: CallSplitIcon,
	// Not B: the composer's field takes bold's keys for itself.
	keys: ["mod+shift+s"],
	forQuery: {
		title: (question) => messages.message("openFor", question),
		placeholder: messages.message("placeholder"),
	},
};

/** The composer's part: nothing outside a session's conversation, or where no tab can open beside it. */
export function SideChatButton({ where: { session, conversation } }: ComposerButtonProps) {
	const open = useOpenConversation();
	if (session === undefined || conversation === undefined || open === undefined) return null;
	return <ForkButton from={conversation} open={open} session={session} />;
}

/** Where a side chat comes from, and what opens its tab. */
type Fork = { readonly session: SessionId; readonly from: ConversationKey; readonly open: OpenConversation };

const NO_READ = [] as const;
const TOUCH = "(pointer: coarse)";

function ForkButton(fork: Fork) {
	const { session, from, open } = fork;
	const { t } = useMessages(messages);
	const hold = useHeld(SideChat, { session }, NO_READ);
	const send = hold.kind === "ready" ? hold.held.can.send : undefined;
	const action = useAction(send);
	const actions = Composer.useActions();
	const placeRef = useRef<HTMLSpanElement>(null);
	const [forking, setForking] = useState(false);

	const forkNow = useCallback(
		async (prompt: string) => {
			if (send === undefined) return undefined;
			setForking(true);
			try {
				const made = await action.run((ctx) => send.fork({ from, prompt }, ctx));
				if (made.kind === "done") open(made.value.conversation);
				return made;
			} finally {
				setForking(false);
			}
		},
		[action, send, from, open],
	);

	// Intercept Enter / Send on `/btw [prompt]` and `/side [prompt]` in capture phase before the composer sends them
	// to the main conversation.
	useEffect(() => {
		if (send === undefined) return;
		const panel = placeRef.current?.closest("[data-composer-footer]")?.parentElement;
		if (!panel) return;

		const submitBtw = (event: Event): boolean => {
			const parsed = parseBtwCommand(actions.getValue());
			if (parsed === undefined) return false;
			event.preventDefault();
			event.stopImmediatePropagation();
			event.stopPropagation();
			actions.insert("", { at: { start: 0, end: parsed.raw.length } });
			actions.clearHistory();
			void forkNow(parsed.prompt).then((made) => {
				if (made !== undefined && made.kind === "failed" && actions.getValue().length === 0) {
					actions.insert(parsed.raw, { at: { start: 0, end: 0 } });
				}
			});
			return true;
		};

		const onKeyDown = (event: KeyboardEvent) => {
			if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
			if (event.key !== "Enter" || event.shiftKey) return;
			if (matchMedia(TOUCH).matches) return;
			const target = event.target instanceof Element ? event.target : null;
			const prompt = target?.closest("[data-message]");
			if (prompt === null || prompt === undefined) return;
			// Let an open suggestions popup handle Enter first (e.g. picking `/btw` from `/`).
			if (prompt.hasAttribute("data-popup-open")) return;
			submitBtw(event);
		};

		const onClick = (event: MouseEvent) => {
			if (event.defaultPrevented || event.button !== 0) return;
			const target = event.target instanceof Element ? event.target : null;
			if (!target?.closest("[data-composer-send]")) return;
			submitBtw(event);
		};

		panel.addEventListener("keydown", onKeyDown, true);
		panel.addEventListener("click", onClick, true);
		return () => {
			panel.removeEventListener("keydown", onKeyDown, true);
			panel.removeEventListener("click", onClick, true);
		};
	}, [send, actions, forkNow]);

	const page = <QuestionPage {...fork} />;
	useCommand(OpenSideChat, send !== undefined ? () => ({ page }) : undefined);
	if (send === undefined) return null;
	return (
		<span className={styles.place} ref={placeRef}>
			<Tooltip.Root>
				<Tooltip.Trigger
					render={
						<IconButton
							aria-label={t("tooltip")}
							className={styles.open}
							data-side-chat-open=""
							disabled={forking}
							hierarchy="tertiary"
							onClick={() => {
								void forkNow("");
							}}
						/>
					}
				>
					<CallSplitIcon />
				</Tooltip.Trigger>
				<Tooltip.Portal>
					<Tooltip.Positioner side="top">
						<Tooltip.Popup>{t("tooltip")}</Tooltip.Popup>
					</Tooltip.Positioner>
				</Tooltip.Portal>
			</Tooltip.Root>
		</span>
	);
}

/**
 * The command menu's page: one choice, for the question typed so far or without one. Picked for a typed question
 * ("Side chat: …"), the page starts with it and has nothing left to ask: it presses its choice itself, as only a pick
 * closes the menu.
 */
function QuestionPage({ session, from, open }: Fork) {
	const { t } = useMessages(messages);
	const question = useCommandMenuQuery().trim();
	const hold = useHeld(SideChat, { session }, NO_READ);
	const send = hold.kind === "ready" ? hold.held.can.send : undefined;
	const action = useAction(send);
	const choice = useRef<HTMLSpanElement>(null);
	const [asked] = useState(question !== "");
	useEffect(() => {
		if (asked) choice.current?.querySelector("button")?.click();
	}, [asked]);
	if (send === undefined) return null;
	return (
		<CommandGroup title={messages.message("title")}>
			<span className={styles.choice} ref={choice}>
				<CommandItem
					hint={question === "" ? t("orAsk") : undefined}
					icon={CallSplitIcon}
					onPick={async () => {
						const made = await action.run((ctx) => send.fork({ from, prompt: question }, ctx));
						if (made.kind === "done") open(made.value.conversation);
						// A refusal shows as the menu's notice.
						return made;
					}}
					title={question === "" ? t("open") : t("openFor", question)}
				/>
			</span>
		</CommandGroup>
	);
}

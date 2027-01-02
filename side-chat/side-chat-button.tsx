// The side chat's command and its button in the composer, both for the conversation that composer writes to. Both open
// the same page of the command menu: its field takes the question, Enter forks the chat and opens the fork's tab.

import { IconButton, Tooltip } from "@earendil-works/elanor-react";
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
import {
	CommandGroup,
	CommandItem,
	useCommandMenuQuery,
	useOpenCommandMenu,
} from "@earendil-works/pi-roam/v1/web/commands";
import {
	type ComposerButtonProps,
	type OpenConversation,
	useOpenConversation,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useState } from "react";
import { SideChat } from "./contract.ts";
import { messages } from "./messages.ts";
import { sideChatPlugin } from "./plugin.ts";
import styles from "./side-chat-button.module.css";

/** Side chat: asks for the question, then opens the fork's tab. */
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

function ForkButton(fork: Fork) {
	const { t } = useMessages(messages);
	const hold = useHeld(SideChat, { session: fork.session }, NO_READ);
	const openMenu = useOpenCommandMenu();
	const may = hold.kind === "ready" && hold.held.can.send !== undefined;
	const page = <QuestionPage {...fork} />;
	useCommand(OpenSideChat, may ? () => ({ page }) : undefined);
	if (!may || openMenu === undefined) return null;
	return (
		<span className={styles.place}>
			<Tooltip.Root>
				<Tooltip.Trigger
					render={
						<IconButton
							aria-label={t("tooltip")}
							className={styles.open}
							data-side-chat-open=""
							hierarchy="tertiary"
							onClick={() => openMenu({ title: t("title"), page })}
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

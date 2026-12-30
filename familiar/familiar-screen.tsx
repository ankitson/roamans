// Familiar's own app in a frame, the same in the Pi's app and in a session's tab. It has its own sign-in, and its page
// allows this Pi to frame it (`fam frame`).
import { Text } from "@earendil-works/elanor-react";
import { ErrorLine, NotAvailable, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useState } from "react";
import { FamiliarAddress } from "./contract.ts";
import styles from "./familiar.module.css";
import { messages } from "./messages.ts";

const NO_READ = [] as const;

export function FamiliarScreen() {
	const { t } = useMessages(messages);
	const hold = useHeld(FamiliarAddress, {}, NO_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const asking = useAction();
	const [address, setAddress] = useState<{ readonly appUrl: string | null }>();
	const look = useEffectEvent((from: NonNullable<typeof held>) =>
		asking.run(async (context) => setAddress(await from.plain.look({}, context))),
	);
	// Once: a later snapshot of the hold has the same address, and a new frame would lose what is being written.
	const wanted = address === undefined ? held : undefined;
	useEffect(() => {
		if (wanted !== undefined) void look(wanted);
	}, [wanted]);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (address === undefined) return <ErrorLine text={asking.error} />;
	if (address.appUrl === null) {
		return (
			<div className={styles.unset}>
				<Text>{t("unset")}</Text>
			</div>
		);
	}
	return <iframe allow="clipboard-write" className={styles.frame} src={address.appUrl} title={t("title")} />;
}

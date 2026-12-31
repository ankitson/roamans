// The typed slugs in this Pi's Settings, under This Pi (owners only): each with a way to remove it.

import { Button } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	RowList,
	RowSheet,
	SmartToyIcon,
	useAction,
	useHeld,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { ModelSlugs } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./slug-picker.module.css";

const PARAMS = {} as const;
const TYPED = ["typed"] as const;

export function TypedSlugsRow() {
	const { t } = useMessages(messages);
	const hold = useHeld(ModelSlugs, PARAMS, TYPED);
	const action = useAction();
	const [open, setOpen] = useState(false);
	if (hold.kind !== "ready") return null;
	const { data, plain } = hold.held;
	const { typed } = data;
	return (
		<>
			<ValueRow
				data={{ "data-model-slugs-typed": String(typed.length) }}
				Icon={SmartToyIcon}
				label={t("typedSlugs")}
				onChoose={() => setOpen(true)}
				value={typed.length === 0 ? t("noneTyped") : String(typed.length)}
			/>
			{open ? (
				<RowSheet
					Icon={SmartToyIcon}
					line={t("typedLine")}
					note={t("typedNote")}
					onClose={() => setOpen(false)}
					title={t("typedSlugs")}
				>
					{() => (
						<>
							<RowList>
								{typed.map(({ provider, slug }) => (
									<div className={styles.typed} key={`${provider} ${slug}`}>
										<span className={styles.use}>{slug}</span>
										<Button
											aria-label={t("removeSlug", slug)}
											data-model-slugs-remove={slug}
											disabled={action.pending}
											hierarchy="secondary"
											onClick={() => void action.run((ctx) => plain.remove({ provider, slug }, ctx))}
										>
											{t("remove")}
										</Button>
									</div>
								))}
							</RowList>
							<ErrorLine text={action.error} />
						</>
					)}
				</RowSheet>
			) : null}
		</>
	);
}

// The import in Settings, under This Pi (owners only): a row, and the sheet that checks a bundle and starts its import.

import { Button } from "@earendil-works/elanor-react";
import {
	DownloadIcon,
	ErrorLine,
	InputRow,
	RowList,
	RowSheet,
	SwitchRow,
	useAction,
	useHeld,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type Tally, ThreadImport } from "./contract.ts";
import { messages } from "./messages.ts";

const PARAMS = {} as const;
const PROGRESS = ["progress"] as const;

export function ImportSettingRow() {
	const { t } = useMessages(messages);
	const hold = useHeld(ThreadImport, PARAMS, PROGRESS);
	const [open, setOpen] = useState(false);
	const [folder, setFolder] = useState("");
	const [archiveSettled, setArchiveSettled] = useState(true);
	const [checked, setChecked] = useState<Tally>();
	const action = useAction();
	if (hold.kind !== "ready") return null;
	const { progress: state } = hold.held.data;
	const { plain } = hold.held;
	const options = { folder: folder.trim(), archiveSettled };
	const check = async () => {
		setChecked(undefined);
		const result = await action.run((ctx) => plain.check(options, ctx));
		if (result.kind === "done") setChecked(result.value);
	};
	const start = async () => {
		const result = await action.run((ctx) => plain.start(options, ctx));
		if (result.kind === "done") setChecked(undefined);
	};
	const busy = action.pending || state.running || options.folder === "";
	const shown = checked ?? (state.running ? undefined : state.result);
	const running = t("running", state.done, state.total);
	return (
		<>
			<ValueRow
				data={{ "data-t3-thread-import": state.running ? "running" : "idle" }}
				label={t("name")}
				onChoose={() => setOpen(true)}
				Icon={DownloadIcon}
				value={state.running ? running : ""}
			/>
			{open ? (
				<RowSheet
					Icon={DownloadIcon}
					data={{ "data-t3-thread-import-sheet": "" }}
					line={t("line")}
					note={t("note")}
					onClose={() => setOpen(false)}
					title={t("name")}
				>
					{() => (
						<>
							<RowList>
								<InputRow
									data={{ "data-t3-thread-import-folder": "" }}
									label={t("folder")}
									onChange={(next) => {
										setFolder(next);
										setChecked(undefined);
									}}
									value={folder}
								/>
								<SwitchRow checked={archiveSettled} label={t("archiveSettled")} onChange={setArchiveSettled} />
							</RowList>
							{state.running ? <p>{running}</p> : null}
							{shown === undefined ? null : <TallyLines done={checked === undefined} tally={shown} />}
							<ErrorLine text={action.error ?? state.error} />
							<Button data-t3-thread-import-check="" disabled={busy} onClick={() => void check()}>
								{t("check")}
							</Button>
							<Button
								data-t3-thread-import-start=""
								disabled={busy || checked === undefined}
								onClick={() => void start()}
							>
								{t("start")}
							</Button>
						</>
					)}
				</RowSheet>
			) : null}
		</>
	);
}

/** What a check found, or an import did. */
function TallyLines({ tally, done }: { readonly tally: Tally; readonly done: boolean }) {
	const { t } = useMessages(messages);
	const { counts, failures, known, newProjects, archived } = tally;
	const fresh = tally.threads - known - (done ? failures.length : 0);
	return (
		<ul data-t3-thread-import-tally="">
			<li>{t(done ? "imported" : "found", fresh, known)}</li>
			<li>{t("counts", counts.user + counts.assistant, counts.calls, counts.images)}</li>
			<li>{t("archived", archived)}</li>
			{newProjects.length === 0 ? null : <li>{t("projects", newProjects.join(", "))}</li>}
			{failures.length === 0 ? null : <li>{t("failed", failures.length, failures[0]!.reason)}</li>}
		</ul>
	);
}

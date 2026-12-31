// Doom Roam's screen, the same in the app and in a session's tab: the games found, then the one played, its engine's own
// page in a frame. Threads work in a frame in Chrome and Edge; in Firefox once this browser has the Pi's page isolated
// (`isolation.ts`), which is offered when the frame says it got none.
import { Button, ButtonLink, Field, Heading, Text, TextArea } from "@earendil-works/elanor-react";
import { ErrorLine, NotAvailable, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { DoomRoamLibrary, ENGINE_VERSIONS, type Engine, ISOLATE_COOKIE, PLAY_PATH } from "./contract.ts";
import styles from "./doom-roam.module.css";
import { messages } from "./messages.ts";
import { bringSaves, countSaves, savesToBring, zipSaves } from "./uzdoom-saves.ts";

const NO_READ = [] as const;

type Library = {
	readonly key: string;
	readonly folders: readonly { readonly path: string; readonly found: boolean }[];
	readonly replaced: boolean;
	readonly wads: readonly {
		readonly name: string;
		readonly tag: string;
		readonly title: string;
		readonly at: string;
		readonly ultimate?: string | undefined;
	}[];
	readonly doom3?: string | undefined;
	readonly soundfont?: string | undefined;
};
type Game = {
	readonly ultimate?: string | undefined;
	readonly id: string;
	readonly title: string;
	readonly note: string;
	readonly address: string;
};

/** Whether this browser asked for an isolated page. */
const isolating = () => document.cookie.split("; ").includes(`${ISOLATE_COOKIE}=1`);

/** Asks for an isolated page from the next load on, or no longer, and loads it. */
function isolate(on: boolean): void {
	// biome-ignore lint/suspicious/noDocumentCookie: the server has to see it with the page's own request.
	document.cookie = `${ISOLATE_COOKIE}=1; Path=/; SameSite=Strict; Max-Age=${on ? 31536000 : 0}`;
	location.reload();
}

export function DoomRoamScreen() {
	const hold = useHeld(DoomRoamLibrary, {}, NO_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const asking = useAction();
	const [library, setLibrary] = useState<Library>();
	const look = useEffectEvent((from: NonNullable<typeof held>) =>
		asking.run(async (context) => setLibrary(await from.plain.look({}, context))),
	);
	// Once: a later snapshot of the hold has the same games.
	const wanted = library === undefined ? held : undefined;
	useEffect(() => {
		if (wanted !== undefined) void look(wanted);
	}, [wanted]);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (library === undefined || held === undefined) return <ErrorLine text={asking.error} />;
	const lookIn = (folders: readonly string[]) =>
		asking.run(async (context) => setLibrary(await held.plain.lookIn({ folders: [...folders] }, context)));
	return <Games error={asking.error} library={library} lookIn={lookIn} pending={asking.pending} />;
}

function Games({
	library,
	lookIn,
	pending,
	error,
}: {
	readonly library: Library;
	readonly lookIn: (folders: readonly string[]) => unknown;
	readonly pending: boolean;
	readonly error: string | undefined;
}) {
	const { t } = useMessages(messages);
	const [playing, setPlaying] = useState<Game>();
	const [blocked, setBlocked] = useState(false);
	const frame = useRef<HTMLIFrameElement>(null);

	useEffect(() => {
		const hear = (event: MessageEvent) => {
			if (event.source === null || event.source !== frame.current?.contentWindow) return;
			if (event.data?.type === "doom-roam:quit") setPlaying(undefined);
			if (event.data?.type !== "doom-roam:isolated" || event.data.isolated === true) return;
			setBlocked(true);
			setPlaying(undefined);
		};
		addEventListener("message", hear);
		return () => removeEventListener("message", hear);
	}, []);

	if (playing !== undefined) {
		return (
			<div className={styles.play} data-doom-roam="playing">
				<iframe
					allow="autoplay; fullscreen; gamepad; cross-origin-isolated"
					className={styles.frame}
					onLoad={() => frame.current?.contentWindow?.focus()}
					ref={frame}
					src={playing.address}
					title={playing.title}
				/>
				<div className={styles.bar}>
					<Button hierarchy="tertiary" onClick={() => setPlaying(undefined)}>
						{t("back")}
					</Button>
				</div>
			</div>
		);
	}

	const page = (engine: Engine, query: Readonly<Record<string, string | undefined>> = {}) => {
		const given = Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined);
		const search = given.length === 0 ? "" : `?${new URLSearchParams(given)}`;
		return `${PLAY_PATH}/${library.key}/${engine}/${ENGINE_VERSIONS[engine]}/index.html${search}`;
	};
	const uzdoom = (query: Readonly<Record<string, string>>) => page("uzdoom", { ...query, sounds: library.soundfont });
	const own: readonly Game[] = [
		...library.wads.map(({ name, tag, title, at, ultimate }) => ({
			ultimate,
			id: tag,
			title,
			note: at,
			address: uzdoom({ iwad: name, owned: tag }),
		})),
		...(library.doom3 === undefined
			? []
			: [{ id: "doom3", title: t("doom3"), note: t("doom3First"), address: page("doom3") }]),
	];
	const free: readonly Game[] = [
		{ id: "freedoom1", title: t("freedoom1"), note: t("free"), address: uzdoom({ iwad: "freedoom1.wad" }) },
		{ id: "freedoom2", title: t("freedoom2"), note: t("free"), address: uzdoom({ iwad: "freedoom2.wad" }) },
		{ id: "files", title: t("files"), note: t("filesHint"), address: uzdoom({}) },
	];
	const on = isolating();
	return (
		<div className={styles.menu} data-doom-roam={blocked ? "blocked" : "menu"}>
			<Heading level={1}>{t("title")}</Heading>
			<Text>{t("intro")}</Text>
			{blocked && !on ? (
				<div className={styles.notice} data-doom-roam-isolate="" role="alert">
					<Text>{t("blocked")}</Text>
					<Text>{t("blockedWhy")}</Text>
					<Button onClick={() => isolate(true)}>{t("turnOn")}</Button>
				</div>
			) : null}
			{blocked && on ? <Text role="alert">{t("stillBlocked")}</Text> : null}
			{own.length === 0 ? <Text>{t("noneFound")}</Text> : null}
			<ul className={styles.games}>
				{[...own, ...free].map((game) => (
					<li className={styles.game} data-doom-roam-game={game.id} key={game.id}>
						<div className={styles.name}>
							<span className={styles.title}>{game.title}</span>
							<span className={styles.note}>{game.note}</span>
						</div>
						{game.ultimate === undefined ? null : <BringSaves edition={game.ultimate} />}
						{blocked ? null : <Button onClick={() => setPlaying(game)}>{t("here")}</Button>}
						<ButtonLink hierarchy="tertiary" href={game.address} rel="noopener" target="_blank">
							{t("tab")}
						</ButtonLink>
					</li>
				))}
			</ul>
			<DownloadSaves />
			<Folders
				error={error}
				folders={library.folders}
				lookIn={lookIn}
				replaced={library.replaced}
				pending={pending}
			/>
			{on ? (
				<div className={styles.notice}>
					<Text>{t("isOn")}</Text>
					<Button hierarchy="tertiary" onClick={() => isolate(false)}>
						{t("turnOff")}
					</Button>
				</div>
			) : null}
		</div>
	);
}

/** Copies the saves of the three-episode Doom to `edition`; drawn while there are any it hasn't. */
function BringSaves({ edition }: { readonly edition: string }) {
	const { t } = useMessages(messages);
	const [waiting, setWaiting] = useState(0);
	const [said, setSaid] = useState<string>();
	useEffect(() => {
		savesToBring(edition).then(setWaiting, () => setWaiting(0));
	}, [edition]);
	const bring = () =>
		bringSaves(edition).then(
			() => {
				setSaid(t("brought"));
				setWaiting(0);
			},
			(error: unknown) => setSaid(String(error)),
		);
	return (
		<>
			{said === undefined ? null : <output>{said}</output>}
			{waiting === 0 ? null : (
				<Button hierarchy="secondary" onClick={bring}>
					{t("bring", waiting)}
				</Button>
			)}
		</>
	);
}

/** Downloads UZDoom's saves of all games as one zip; drawn while this browser has any. */
function DownloadSaves() {
	const { t } = useMessages(messages);
	const [count, setCount] = useState(0);
	const [failed, setFailed] = useState<string>();
	useEffect(() => {
		countSaves().then(setCount, () => setCount(0));
	}, []);
	const download = () =>
		zipSaves().then(
			(zip) => {
				const link = document.createElement("a");
				link.href = URL.createObjectURL(zip);
				link.download = "uzdoom-saves.zip";
				link.click();
				setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
			},
			(error: unknown) => setFailed(String(error)),
		);
	if (count === 0) return null;
	return (
		<div className={styles.notice} data-doom-roam-saves="">
			<Text>{t("downloadHint")}</Text>
			<ErrorLine text={failed} />
			<Button hierarchy="secondary" onClick={download}>
				{t("download", count)}
			</Button>
		</div>
	);
}

/** Where the server looks for games: a field of folders, one per line. */
function Folders({
	folders,
	replaced,
	lookIn,
	pending,
	error,
}: {
	readonly folders: Library["folders"];
	readonly replaced: boolean;
	readonly lookIn: (folders: readonly string[]) => unknown;
	readonly pending: boolean;
	readonly error: string | undefined;
}) {
	const { t } = useMessages(messages);
	// What the person typed; none: the folders as they are.
	const [typed, setTyped] = useState<string>();
	const missing = folders.filter(({ found }) => !found).map(({ path }) => path);
	const text = typed ?? folders.map(({ path }) => path).join("\n");
	return (
		<div className={styles.folders}>
			<Field.Root>
				<Field.Label>{t("folders")}</Field.Label>
				<TextArea
					autoComplete="off"
					data-doom-roam-folders
					onValueChange={setTyped}
					rows={3}
					spellCheck={false}
					value={text}
				/>
				<Field.Description>{t("foldersHint")}</Field.Description>
			</Field.Root>
			{replaced ? <Text>{t("replaced")}</Text> : null}
			{missing.length > 0 ? <Text>{`${t("missing")} ${missing.join(", ")}`}</Text> : null}
			<ErrorLine text={error} />
			<Button disabled={pending} hierarchy="secondary" onClick={() => lookIn(text.split("\n"))}>
				{t("look")}
			</Button>
		</div>
	);
}

// The Orbit app: the scene over the whole main area, a real link on every planet (its session), and over it the
// greeting, a new session, and the statuses to highlight. It draws the same wherever it is opened: every session the
// reader may see in this Pi.
import { PI_WORKSPACE, type SelectionRow, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	type AppProps,
	ErrorLine,
	useAction,
	useLinks,
	useMe,
	useMessages,
	useNarrowViewport,
	useSelection,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { markOf, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { type MouseEvent, memo, type PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { OrbitApp, OrbitSessions } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./orbit.module.css";
import { type Body, type BodyStatus, Scene } from "./scene.ts";

/** The most planets drawn: more would only be dust. */
const MOST_PLANETS = 48;
/** Up to this many planets, each always shows its name; above it, only those that ask for attention. */
const NAMES_FOR = 14;
/** The same on a phone, where names would cover each other sooner. */
const NAMES_FOR_NARROW = 4;
const STATUSES: readonly BodyStatus[] = ["working", "unread", "failed", "idle"];
const INFO = ["info"] as const;
/** Links leave Orbit for what the target opens in: by default a move to a session would stay in this app. */
const LEAVE = { kind: "default" } as const;
const NO_ROWS: readonly SelectionRow<WorkspaceId>[] = [];

export function OrbitAppView(_props: AppProps) {
	const { t } = useMessages(messages);
	const list = useSelection(OrbitSessions, { workspace: PI_WORKSPACE, screen: OrbitApp });
	const older = useAction();
	const [only, setOnly] = useState<BodyStatus>();
	const all = list.kind === "ready" ? list.rows : NO_ROWS;
	const rows = useMemo(() => all.slice(0, MOST_PLANETS), [all]);
	const { canvas, scene } = useScene(rows, only);
	const drag = useDrag(scene);
	const named = rows.length <= (useNarrowViewport() ? NAMES_FOR_NARROW : NAMES_FOR);
	const counts = useMemo(() => countsOf(rows), [rows]);
	const more = list.kind === "ready" && list.moreAfter;

	return (
		<section aria-label={t("app")} className={styles.app} data-orbit={list.kind} {...drag}>
			<canvas className={styles.sky} ref={canvas} />
			<ul aria-label={t("planets")} className={styles.planets}>
				{rows.map((row) => (
					<Planet key={row.row} named={named} row={row} scene={scene} />
				))}
			</ul>
			<header className={styles.head}>
				<Greeting />
				<p className={styles.count}>
					{list.kind !== "ready"
						? null
						: rows.length === 0
							? t("empty")
							: more || all.length > rows.length
								? t("sessionsMore", rows.length)
								: t("sessions", rows.length)}
				</p>
				{list.kind === "unavailable" ? <p className={styles.count}>{t("unavailable")}</p> : null}
				{list.kind === "failed" ? <ErrorLine text={list.error} /> : null}
			</header>
			<Launch />
			<footer className={styles.foot}>
				<fieldset aria-label={t("filters")} className={styles.filters}>
					{STATUSES.map((status) => (
						<button
							aria-pressed={only === status}
							className={styles.filter}
							data-status={status}
							disabled={counts[status] === 0 && only !== status}
							key={status}
							onClick={() => setOnly(only === status ? undefined : status)}
							type="button"
						>
							<i aria-hidden="true" className={styles.dot} />
							{t(status)}
							<span className={styles.number}>{counts[status]}</span>
						</button>
					))}
					{more && rows.length < MOST_PLANETS ? (
						<button
							className={styles.filter}
							disabled={older.pending}
							onClick={() => older.run((context) => list.more(context))}
							type="button"
						>
							{t("older")}
						</button>
					) : null}
				</fieldset>
				<ErrorLine text={older.error} />
				<p className={styles.hint}>{t("hint")}</p>
			</footer>
		</section>
	);
}

/** The scene in its canvas, showing `rows`, only those of status `only` lit. */
function useScene(rows: readonly SelectionRow<WorkspaceId>[], only: BodyStatus | undefined) {
	const canvas = useRef<HTMLCanvasElement>(null);
	const [scene, setScene] = useState<Scene>();
	useEffect(() => {
		if (canvas.current === null) return;
		const made = Scene.in(canvas.current);
		setScene(made);
		return () => made?.close();
	}, []);
	useEffect(() => scene?.show(rows.map(bodyOf)), [scene, rows]);
	useEffect(() => scene?.only(only), [scene, only]);
	// React listens to the wheel passively: zooming must keep the page from scrolling, so it is listened to here.
	useEffect(() => {
		const area = canvas.current?.parentElement;
		if (area === null || area === undefined || scene === undefined) return;
		const zoom = (event: WheelEvent) => {
			event.preventDefault();
			scene.zoom(event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY);
		};
		area.addEventListener("wheel", zoom, { passive: false });
		return () => area.removeEventListener("wheel", zoom);
	}, [scene]);
	return { canvas, scene };
}

/** Dragging anywhere but on a control turns the system; moving only leans the sky after the pointer. */
function useDrag(scene: Scene | undefined) {
	const from = useRef<{ x: number; y: number }>(undefined);
	const end = () => {
		from.current = undefined;
	};
	return {
		onPointerDown: (event: PointerEvent<HTMLElement>) => {
			if (event.button !== 0 || (event.target as Element).closest("a, button") !== null) return;
			from.current = { x: event.clientX, y: event.clientY };
			event.currentTarget.setPointerCapture(event.pointerId);
		},
		onPointerMove: (event: PointerEvent<HTMLElement>) => {
			const box = event.currentTarget.getBoundingClientRect();
			scene?.lookAt(
				((event.clientX - box.left) / box.width) * 2 - 1,
				((event.clientY - box.top) / box.height) * 2 - 1,
			);
			if (from.current === undefined) return;
			scene?.drag(event.clientX - from.current.x, event.clientY - from.current.y);
			from.current = { x: event.clientX, y: event.clientY };
		},
		onPointerUp: end,
		onPointerCancel: end,
	};
}

/** One session's link, which the scene keeps on its planet: its name, and its status and age when pointed at. */
const Planet = memo(function Planet({
	row,
	named,
	scene,
}: {
	readonly row: SelectionRow<WorkspaceId>;
	readonly named: boolean;
	readonly scene: Scene | undefined;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const item = useRef<HTMLLIElement>(null);
	const id = row.row;
	const status = markOf(row);
	const target = { kind: "workspace", workspace: id } as const;
	useEffect(() => {
		scene?.link(id, item.current);
		return () => {
			scene?.link(id, null);
			scene?.point(undefined);
		};
	}, [scene, id]);
	const land = (event: MouseEvent) => {
		// A new tab or window is the browser's to open.
		if (scene === undefined || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		event.preventDefault();
		scene.dive(id, () => links.open(target, LEAVE));
	};
	return (
		<li className={styles.planet} data-status={status} ref={item}>
			<a
				className={styles.link}
				data-named={named || status !== "idle"}
				draggable={false}
				href={links.href(target, LEAVE)}
				onBlur={() => scene?.point(undefined)}
				onClick={land}
				onFocus={() => scene?.point(id)}
				onPointerEnter={() => scene?.point(id)}
				onPointerLeave={() => scene?.point(undefined)}
			>
				<span className={styles.label}>
					<span className={styles.name}>{row.name}</span>
					<span className={styles.facts}>
						<i aria-hidden="true" className={styles.dot} />
						{t(status)} <TimeAgo at={row.touchedAt} />
					</span>
				</span>
			</a>
		</li>
	);
});

/** The greeting for the hour, by the reader's first name. */
function Greeting() {
	const { t } = useMessages(messages);
	const me = useMe();
	const [hour] = useState(() => new Date().getHours());
	const part = hour < 5 || hour >= 23 ? "night" : hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
	const name = me?.kind === "person" ? (me.name.trim().split(/\s+/)[0] ?? "") : "";
	return <h1 className={styles.title}>{name === "" ? t("app") : t(part, name)}</h1>;
}

/** The way to a new session: Pi itself, which opens in its own app's start; none for a reader not present there. */
function Launch() {
	const { t } = useMessages(messages);
	const links = useLinks();
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const info = pi.kind === "ready" ? pi.held.data.info : undefined;
	if (info?.present !== true) return null;
	const target = { kind: "workspace", workspace: info.workspace } as const;
	return (
		<a className={styles.launch} href={links.href(target, LEAVE)}>
			<AddIcon /> {t("launch")}
		</a>
	);
}

/** A session as the scene draws it: a moon for each of its conversations at work. */
function bodyOf(row: SelectionRow<WorkspaceId>): Body {
	const busy = row.summary?.busy;
	return { id: row.row, status: markOf(row), moons: typeof busy === "number" ? Math.min(5, busy) : 0 };
}

function countsOf(rows: readonly SelectionRow<WorkspaceId>[]): Readonly<Record<BodyStatus, number>> {
	const counts = { working: 0, unread: 0, failed: 0, idle: 0 };
	for (const row of rows) counts[markOf(row)] += 1;
	return counts;
}

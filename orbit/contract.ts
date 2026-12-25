// The Orbit app and the list it draws. Data only: every facet imports it.
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { orbitPlugin } from "./plugin.ts";

/** The Orbit app (`ankit.orbit.app`). */
export const OrbitApp = orbitPlugin.app("app");

/** Every session below a workspace that its viewer may see, the newest activity first. */
export const OrbitSessions = orbitPlugin.selection("sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});

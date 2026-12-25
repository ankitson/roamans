// Orbit on the server: it serves the one list the app draws. Each viewer gets only the sessions they may see.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveSelections } from "@earendil-works/pi-roam/v1/server";
import { OrbitSessions } from "./contract.ts";

export default defineFacet((host) => {
	serveSelections(host, [OrbitSessions]);
});

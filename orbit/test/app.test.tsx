// Orbit on page stand-ins: every session is a link named by it, whatever its depth; the buttons count and highlight a
// status; a row's change shows live. jsdom draws no canvas, so this proves the page part without a scene.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it, mock } from "node:test";
import { BACKGROUND_CONTEXT as context, type EpochMs } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { OrbitSessions } from "../contract.ts";
import orbitWeb from "../web.tsx";

const pi = ids.workspace("pi");
const place = ids.workspace("place");

function Page() {
	return <PageView current page={usePageView()} />;
}

let page: PageStandIns;
let noCanvas: ReturnType<typeof mock.method>;
beforeEach(() => {
	noCanvas = mock.method(HTMLCanvasElement.prototype, "getContext", () => null);
});
afterEach(async () => {
	await page.close(context);
	noCanvas.mock.restore();
});

function session(id: string, name: string, attention: "working" | "failed" | "none", touchedAt: number) {
	return {
		workspace: ids.workspace(id),
		kind: SessionWorkspace.name,
		name,
		facts: { attention, touchedAt: touchedAt as EpochMs },
	};
}

it("links every session it lists and highlights one status", async () => {
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				children: [
					session("one", "Fix login", "working", 3000),
					{
						workspace: place,
						kind: ids.kind("pi.coding.project"),
						name: "Shop",
						children: [session("two", "Deploy", "failed", 2000), session("three", "Notes", "none", 1000)],
					},
				],
			},
			selections: [
				{ selection: OrbitSessions, workspace: pi, rows: ["one", "two", "three"].map((id) => ids.workspace(id)) },
			],
			builtIns: ["things", "sessions", "transcript", "mentions", "preferences"],
			facets: [{ name: "ankit.orbit", facet: orbitWeb }],
			address: "/?app=ankit.orbit.app",
		},
		context,
	);
	page.render(<Page />);
	for (const name of [/Fix login/, /Deploy/, /Notes/]) await page.screen.findByRole("link", { name });
	await page.screen.findByText("3 sessions in orbit");
	const working = page.screen.getByRole("button", { name: /Working/ });
	assert.match(working.textContent ?? "", /1$/);
	await page.user.click(working);
	assert.equal(working.getAttribute("aria-pressed"), "true");
	assert.ok(page.screen.getByRole("button", { name: /Unread/ }).hasAttribute("disabled"), "none is unread");
});

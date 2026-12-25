// The settings file: what it sets, over which defaults, and that a broken save changes nothing.
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { settingsOf, t3Settings } from "../t3-settings.ts";

it("takes T3 on this machine while nothing is set, and links to it there", () => {
	assert.deepEqual(t3Settings({}), {
		apiUrl: "http://127.0.0.1:3773",
		webUrl: "http://127.0.0.1:3773",
		tokenFile: join(homedir(), ".config/pi/t3-watch-token"),
	});
	assert.deepEqual(t3Settings({ apiUrl: "http://t3/", webUrl: "https://web//", tokenFile: "/t" }), {
		apiUrl: "http://t3",
		webUrl: "https://web",
		tokenFile: "/t",
	});
});

it("puts the Pi's own file before the device policy's, and keeps the last good one", () => {
	const admin = { kind: "read", value: { apiUrl: "http://a", webUrl: "http://b" }, sources: [] } as const;
	const own = { value: { webUrl: "http://own" }, sources: [] } as const;
	for (const pi of [{ kind: "read", ...own } as const, { kind: "unreadable", problems: [], held: own } as const]) {
		const { apiUrl, webUrl } = settingsOf({ layers: { admin, pi } });
		assert.deepEqual([apiUrl, webUrl], ["http://a", "http://own"]);
	}
});

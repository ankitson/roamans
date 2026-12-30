// The plugin on the server: where Familiar's app is, leave for the Pi's page to frame it, and the route Familiar wakes
// its session through. A wake-up says only that there is something: the session's agent asks Familiar what.
import { createHash, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { type Ctx, contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import {
	admitOwner,
	ConfigFiles,
	configFile,
	Http,
	type HttpRequest,
	type HttpResponse,
	ServerRuntime,
} from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { FamiliarAddress, WAKE_PATH } from "./contract.ts";
import { FamiliarFile, reportFamiliarSettings, settingsOf } from "./familiar-settings.ts";
import { familiarPlugin } from "./plugin.ts";

/** What the session's agent reads. Nothing of the request gets into it. */
export const WAKE_TEXT =
	"Familiar has something new. Run `fam inbox --via roam` and reply with exactly what it prints.";

/** Each wake-up's own id, so one sent twice is placed once. */
const WAKE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export default defineFacet((host, self) => {
	self.contribute(ConfigFiles, [FamiliarFile]);
	reportFamiliarSettings(host);

	host.serve(
		FamiliarAddress,
		(_params, _principal, _admitted, self) => {
			const file = self.follow(configFile(self, FamiliarFile).attach);
			return { look: async () => ({ appUrl: settingsOf(file.value).appUrl ?? null }) };
		},
		{ admit: admitOwner },
	);

	// The Pi's page may frame Familiar's app, at the address set and no other.
	contribute(host, familiarPlugin.id("frame"), (self) => {
		const file = self.follow(configFile(self, FamiliarFile).attach);
		const framed = self.derive([file], ([state]) => {
			const { appUrl } = settingsOf(state);
			return { csp: { "frame-src": appUrl === undefined ? [] : [appUrl] } };
		});
		self.contribute(Http, framed);
	});

	contribute(host, familiarPlugin.id("wake"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const file = self.follow(configFile(self, FamiliarFile).attach);
		// As the server, which alone may send for a plugin. The session's worker starts if it is down.
		const wake = async (request: HttpRequest, ctx: Ctx): Promise<HttpResponse> => {
			const { session, tokenFile } = settingsOf(file.value);
			if (session === undefined || !(await carriesToken(request, tokenFile))) return { kind: "error", status: 404 };
			const requestId = request.headers.get("x-familiar-wake") ?? "";
			if (!WAKE_ID.test(requestId)) return { kind: "error", status: 400 };
			await runtime.value.host.root(
				async (root) =>
					(await root.get(SessionControl, { session })).send(
						{
							text: WAKE_TEXT,
							author: { kind: "plugin", plugin: familiarPlugin.name, name: "Familiar" },
							requestId,
							whenBusy: "followUp",
						},
						root,
					),
				ctx,
			);
			return { kind: "json", value: {} };
		};
		self.contribute(Http, {
			// The token decides, not a sign-in: Familiar is no person here.
			routes: { [`POST ${WAKE_PATH}`]: { public: true, handler: wake } },
		});
	});
});

/** Whether `request` carries the token in `tokenFile`; without a file, or one that can't be read, none does. */
async function carriesToken(request: HttpRequest, tokenFile: string | undefined): Promise<boolean> {
	const given = /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
	if (given === undefined || tokenFile === undefined) return false;
	const token = (await readFile(tokenFile, "utf8").catch(() => "")).trim();
	return token.length >= 32 && timingSafeEqual(digest(given), digest(token));
}

const digest = (text: string) => createHash("sha256").update(text).digest();

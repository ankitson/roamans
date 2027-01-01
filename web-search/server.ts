// The server's side: the switches, the settings file, and the searches and pages of the sessions' agents.

import { allow, constant, defineFacet, deny, invalid } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { ConfigFiles, configFile } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { WEB_TOOLS, Web, WebToolsKind } from "./contract.ts";
import { PageReader, searchWeb } from "./lookups.ts";
import { webSearchPlugin } from "./plugin.ts";
import { reportSettings, SettingsFile, settingsOf } from "./settings.ts";

const Switches = webSearchPlugin.thingValue(WebToolsKind, "switches", switchesValue(WEB_TOOLS));

export default defineFacet((host, self) => {
	self.contribute(ConfigFiles, [SettingsFile]);
	reportSettings(host);
	serveToolSwitches(host, WebToolsKind, WEB_TOOLS, Switches);

	const pages = new PageReader();
	host.serve(
		Web,
		(_params, _principal, _admitted, self) => {
			const file = self.follow(configFile(self, SettingsFile).attach);
			/** The agent reads why something failed. */
			const told = async <T>(work: Promise<T>): Promise<T> => {
				try {
					return await work;
				} catch (error) {
					throw invalid("args", error instanceof Error ? error.message : String(error));
				}
			};
			return {
				search: (asked, ctx) => told(searchWeb(asked, settingsOf(file.value), ctx.abortSignal)),
				read: ({ url, offset }, ctx) => told(pages.part(url, offset, settingsOf(file.value).exa, ctx.abortSignal)),
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("web-search: a session's agents only"),
				),
		},
	);
});

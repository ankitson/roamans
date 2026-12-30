// The plugin on the page: the import under This Pi in Settings, and the notices of imported transcripts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { PiSettings } from "@earendil-works/pi-roam/v1/web";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { ImportSettingRow } from "./import-setting.tsx";
import { messages } from "./messages.ts";
import { Notice } from "./notice.tsx";
import { NoticeEntry } from "./own.ts";
import { threadImportPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	entryRenderer(self, NoticeEntry, Notice);
	self.contribute(PiSettings, [
		{ slot: "this-pi", part: threadImportPlugin.id("import"), order: 30, component: ImportSettingRow },
	]);
	self.contribute(Translations, messages.translations);
});

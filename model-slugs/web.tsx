// The plugin on the page: the model picker in place of Pi Roam's own, and the typed slugs' setting.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, componentOf, PiSettings } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker } from "@earendil-works/pi-roam/v1/web/providers";
import { messages } from "./messages.ts";
import { modelSlugsPlugin } from "./plugin.ts";
import { SlugPicker } from "./slug-picker.tsx";
import { TypedSlugsRow } from "./typed-slugs-setting.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Components, [componentOf(ModelPicker, SlugPicker, { replaces: true })]);
	self.contribute(PiSettings, [
		{ slot: "this-pi", part: modelSlugsPlugin.id("typed"), order: 21, component: TypedSlugsRow },
	]);
	self.contribute(Translations, messages.translations);
});

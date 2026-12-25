// The maker of the plugin's names: each is `ankit.t3-watch.<short>`. It imports nothing of the plugin's own, so every
// file declaring a name imports it without a cycle.

import { plugin } from "@earendil-works/pi-roam/v1";

/** The maker of the plugin's names. */
export const t3WatchPlugin = plugin("ankit.t3-watch");

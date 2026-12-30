// The maker of the plugin's names: each is `ankit.familiar.<short>`. It imports nothing of the plugin's own, so every
// file declaring a name imports it without a cycle.

import { plugin } from "@earendil-works/pi-roam/v1";

export const familiarPlugin = plugin("ankit.familiar");

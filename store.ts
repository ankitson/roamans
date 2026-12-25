// What Doom Roam keeps: the key of its pages' address and the folders to look for games in, a row each.
import { randomBytes } from "node:crypto";
import { arr, type FacetHost, method, obj, type PiRoamPrincipal, str } from "@earendil-works/pi-roam/v1";
import { doomRoamPlugin } from "./plugin.ts";

export const DoomRoamStore = doomRoamPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		/** Made at the first ask. */
		key: method(obj({}), str()),
		/** Empty while the owner chose none. */
		folders: method(obj({}), arr(str())),
		setFolders: method(obj({ folders: arr(str()) })),
	},
});

const Kept = doomRoamPlugin.table("kept", { version: 1, columns: { name: str(), value: str() }, key: ["name"] });

/** Serves `DoomRoamStore` on `host`. */
export function serveDoomRoamStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(DoomRoamStore, (_params, self) => {
		const rows = self.table(Kept);
		return {
			key: (_args, ctx) =>
				self.tx(async (tx) => {
					const kept = await tx.get(rows, { name: "key" });
					if (kept !== undefined) return kept.value;
					const value = randomBytes(24).toString("base64url");
					tx.put(rows, { name: "key", value });
					return value;
				}, ctx),
			folders: (_args, ctx) =>
				self.tx(async (tx) => {
					const kept = await tx.get(rows, { name: "folders" });
					return kept === undefined ? [] : kept.value.split("\n");
				}, ctx),
			setFolders: ({ folders }, ctx) =>
				self.tx(async (tx) => {
					if (folders.length === 0) tx.delete(rows, { name: "folders" });
					else tx.put(rows, { name: "folders", value: folders.join("\n") });
					return null;
				}, ctx),
		};
	});
}

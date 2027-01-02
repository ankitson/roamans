// The plugin on a session's worker: answers which tools a conversation's agent has, as the next request would offer them.

import { defineFacet, invalid, until } from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import { admitBySessionAccess } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness, topLevel } from "@earendil-works/pi-roam/v1/worker/harness";
import { SessionTools } from "./contract.ts";
import { toolRows } from "./tool-rows.ts";

export default defineFacet((host) => {
	host.serve(
		SessionTools,
		({ conversation }, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const id = conversationId(conversation);
			return {
				list: async (_args, ctx) => {
					// A worker just started opens its harness first, then gets its tools.
					const open = (await until(harness, (value) => value !== undefined, ctx))!;
					await open.ready(ctx);
					const found = await open.durable.conversation(id, ctx);
					if (found === undefined) throw invalid("args", `slash-menu: no conversation ${conversation} here`);
					const main = await topLevel(
						{ conversationId: id, commit: (change, context) => open.durable.commit(change, context) },
						ctx,
					);
					return toolRows(await found.agent(ctx), main);
				},
			};
		},
		{ admit: admitBySessionAccess(SessionTools) },
	);
});

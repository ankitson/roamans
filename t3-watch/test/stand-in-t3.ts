// A stand-in for T3's HTTP API: its descriptor and its bounded thread snapshots, with T3's error answers.
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** A stand-in T3 a test drives. */
export type StandInT3 = {
	readonly url: string;
	/** The one token it takes. */
	readonly token: string;
	/** The threads it has: each one's snapshot by its id. */
	readonly threads: Map<string, unknown>;
	/** The thread ids it was asked for. */
	readonly asked: string[];
	/** The orchestration protocol it speaks. */
	protocol: number;
	/** Answers every thread with this status instead, with no body. */
	failing: number | undefined;
	close(): Promise<void>;
};

/** Starts a stand-in T3 on a free port. */
export async function standInT3(): Promise<StandInT3> {
	const server = createServer((request, response) => {
		const answer = (status: number, body?: unknown) => {
			response.writeHead(status, { "content-type": "application/json", connection: "close" });
			response.end(body === undefined ? "" : JSON.stringify(body));
		};
		const { pathname } = new URL(request.url!, "http://t3");
		if (pathname === "/.well-known/t3/environment")
			return answer(200, { environmentId: "env-1", orchestrationProtocolVersion: t3.protocol });
		if (t3.failing !== undefined) return answer(t3.failing);
		if (request.headers.authorization !== `Bearer ${t3.token}`) return answer(401, { code: "auth_invalid" });
		if (request.headers["x-t3-orchestration-protocol"] !== String(t3.protocol)) return answer(400);
		const id = /^\/api\/orchestration\/threads\/([^/]+)\/bounded$/.exec(pathname)?.[1];
		if (id === undefined) return answer(404);
		const thread = decodeURIComponent(id);
		t3.asked.push(thread);
		const found = t3.threads.get(thread);
		if (found === undefined) return answer(404, { code: "not_found", reason: "thread_not_found", traceId: "t" });
		answer(200, found);
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const t3: StandInT3 = {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
		token: "stand-in-token",
		threads: new Map(),
		asked: [],
		protocol: 2,
		failing: undefined,
		close: async () => {
			if (!server.listening) return;
			server.close();
			await once(server, "close");
		},
	};
	return t3;
}

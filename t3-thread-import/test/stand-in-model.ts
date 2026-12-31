// A stand-in for an OpenAI-compatible endpoint, as models.json names one: it answers a script and says how many tokens
// each request had, so a test has a large context without sending one.
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** One scripted answer: a text or a call of code mode, and the size its request is said to have had. */
export type Answer = { readonly text: string } & Said;
type Call = { readonly script: string } & Said;
type Said = { readonly tokens: number };

export type StandInModel = {
	readonly baseUrl: string;
	/** The next answers to the agent, one per request. */
	readonly answers: (Answer | Call)[];
	/** The requests so far, in order: the agent's, or a compaction's for its summary. */
	readonly requests: { readonly kind: "agent" | "summary"; readonly body: string }[];
	/** Summaries wait for this before they are answered. */
	summaryGate: Promise<void> | undefined;
	close(): Promise<void>;
};

/** Starts a stand-in model on a free port. */
export async function standInModel(): Promise<StandInModel> {
	const server = createServer(async (request, response) => {
		let body = "";
		for await (const chunk of request) body += chunk;
		// The words Durable's summary request starts with.
		const kind = body.includes("context summarization assistant") ? "summary" : "agent";
		model.requests.push({ kind, body });
		if (kind === "summary") await model.summaryGate;
		const answer = kind === "summary" ? { text: "THE SUMMARY", tokens: 1_000 } : model.answers.shift();
		if (answer === undefined) return response.writeHead(400).end('{"error":{"message":"no answer scripted"}}');
		const called = "script" in answer;
		const call = { index: 0, id: "call_1", type: "function" };
		const delta = called
			? {
					tool_calls: [
						{ ...call, function: { name: "codemode", arguments: JSON.stringify({ code: answer.script }) } },
					],
				}
			: { content: answer.text };
		const usage = { prompt_tokens: answer.tokens, completion_tokens: 10, total_tokens: answer.tokens + 10 };
		const chunk = { id: "answer", object: "chat.completion.chunk", created: 0, model: "stand-in" };
		response.writeHead(200, { "content-type": "text/event-stream" });
		for (const event of [
			{ ...chunk, choices: [{ index: 0, delta: { role: "assistant", ...delta }, finish_reason: null }] },
			{ ...chunk, choices: [{ index: 0, delta: {}, finish_reason: called ? "tool_calls" : "stop" }] },
			{ ...chunk, choices: [], usage },
		])
			response.write(`data: ${JSON.stringify(event)}\n\n`);
		response.end("data: [DONE]\n\n");
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const model: StandInModel = {
		baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
		answers: [],
		requests: [],
		summaryGate: undefined,
		close: async () => {
			server.closeAllConnections();
			server.close();
			await once(server, "close");
		},
	};
	return model;
}

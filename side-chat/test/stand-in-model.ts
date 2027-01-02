// A stand-in for an OpenAI-compatible endpoint, as models.json names one: the test answers each request from its body.
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** An answer: a text, or a call of code mode. */
export type Answer = { readonly text: string } | { readonly script: string };

export type StandInModel = {
	readonly baseUrl: string;
	/** Answers a request from its body, which holds the conversation so far. */
	answer: (body: string) => Answer | Promise<Answer>;
	/** The bodies of the requests so far, in order. */
	readonly requests: string[];
	close(): Promise<void>;
};

/** Starts a stand-in model on a free port. */
export async function standInModel(): Promise<StandInModel> {
	const server = createServer(async (request, response) => {
		let body = "";
		for await (const chunk of request) body += chunk;
		model.requests.push(body);
		const answer = await model.answer(body);
		const called = "script" in answer;
		const call = { index: 0, id: "call_1", type: "function" };
		const delta = called
			? {
					tool_calls: [
						{ ...call, function: { name: "codemode", arguments: JSON.stringify({ code: answer.script }) } },
					],
				}
			: { content: answer.text };
		const usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 };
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
		answer: () => ({ text: "No answer scripted." }),
		requests: [],
		close: async () => {
			server.closeAllConnections();
			server.close();
			await once(server, "close");
		},
	};
	return model;
}

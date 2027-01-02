// A stand-in for an OpenAI-compatible endpoint, as models.json names one: it answers a script and says how many tokens
// each request had, so a test has a large context without sending one.
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** One scripted answer: a text, a call of code mode or a handoff, and the size its request is said to have had. */
export type Answer = { readonly text: string } & Said;
type Call = ({ readonly script: string } | { readonly handoff: string }) & Said;
type Said = { readonly tokens: number };

export type StandInModel = {
	readonly baseUrl: string;
	/** The next answers to the agent, one per request. */
	readonly answers: (Answer | Call)[];
	/** A subagent: what its requests say and the agent's don't, and its one answer, given once `gate` resolves. */
	subagent: { is(body: string): boolean; readonly gate: Promise<void>; readonly answer: Answer } | undefined;
	/** The requests so far, in order: the agent's, its subagent's, or a compaction's for its summary. */
	readonly requests: { readonly kind: "agent" | "subagent" | "summary"; readonly body: string }[];
	/** Summaries wait for this before they are answered. */
	summaryGate: Promise<void> | undefined;
	close(): Promise<void>;
};

const SUMMARY: Answer = { text: "THE SUMMARY", tokens: 1_000 };

/** Starts a stand-in model on a free port. */
export async function standInModel(): Promise<StandInModel> {
	const server = createServer(async (request, response) => {
		let body = "";
		for await (const chunk of request) body += chunk;
		// The words Durable's summary request starts with.
		const kind = body.includes("context summarization assistant")
			? "summary"
			: model.subagent?.is(body)
				? "subagent"
				: "agent";
		model.requests.push({ kind, body });
		if (kind === "summary") await model.summaryGate;
		if (kind === "subagent") await model.subagent?.gate;
		const scripted = {
			summary: () => SUMMARY,
			subagent: () => model.subagent?.answer,
			agent: () => model.answers.shift(),
		};
		const answer = scripted[kind]();
		if (answer === undefined) return response.writeHead(400).end('{"error":{"message":"no answer scripted"}}');
		const called = !("text" in answer);
		const call = { index: 0, id: "call_1", type: "function" };
		const delta = called
			? {
					tool_calls: [
						{
							...call,
							function:
								"script" in answer
									? { name: "codemode", arguments: JSON.stringify({ code: answer.script }) }
									: { name: "handoff", arguments: JSON.stringify({ text: answer.handoff }) },
						},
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
		subagent: undefined,
		close: async () => {
			server.closeAllConnections();
			server.close();
			await once(server, "close");
		},
	};
	return model;
}

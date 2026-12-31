// Tool calls as Pi Roam's own cards draw them: other harnesses' names for the four coding tools become `read`, `write`,
// `edit` and `bash` with those tools' arguments. Every other tool keeps its name and arguments.

import type { AssistantPart, Json } from "./format.ts";

type Args = { readonly [key: string]: Json };
type Call = { readonly name: string; readonly args: Args };

/** `args` with `path` for `file_path`, everything else kept. */
function withPath({ file_path, ...rest }: Args): Args {
	return file_path === undefined ? rest : { path: file_path, ...rest };
}

const replacement = ({ old_string, new_string }: Args): Args => ({
	oldText: old_string ?? "",
	newText: new_string ?? "",
});

export function codingCall(name: string, args: Args): Call {
	switch (name) {
		case "Bash":
			return { name: "bash", args };
		case "Read":
			return { name: "read", args: withPath(args) };
		case "Write":
			return { name: "write", args: withPath(args) };
		case "Edit": {
			const { old_string, new_string, ...rest } = args;
			return {
				name: "edit",
				args: {
					...withPath(rest),
					edits: [replacement({ old_string: old_string ?? "", new_string: new_string ?? "" })],
				},
			};
		}
		case "MultiEdit": {
			const { edits, ...rest } = args;
			const list = Array.isArray(edits) ? (edits as readonly Args[]) : [];
			return { name: "edit", args: { ...withPath(rest), edits: list.map(replacement) } };
		}
		default:
			return { name, args };
	}
}

export function callPart(id: string, name: string, args: unknown): Extract<AssistantPart, { type: "call" }> {
	const object =
		typeof args === "object" && args !== null && !Array.isArray(args)
			? args
			: args === undefined
				? {}
				: { input: args };
	return { type: "call", id, ...codingCall(name, object as Args) };
}

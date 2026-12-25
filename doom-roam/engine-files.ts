// How the engines' pages and files are answered. They are other projects' code on the Pi's own origin (their saves need
// one), so their CSP lets them load and call nothing but their own folder: not the Pi, nor anywhere else.
import { open, readFile, stat } from "node:fs/promises";
import { extname } from "node:path";

const TYPES: Readonly<Record<string, string>> = {
	".css": "text/css",
	".js": "text/javascript",
	".json": "application/json",
	".wasm": "application/wasm",
};

/** Sent once: its address changes with it (an engine's version, a game's tag). */
export const FOR_GOOD = { "Cache-Control": "private, max-age=31536000, immutable" };
export const NOT_KEPT = { "Cache-Control": "no-store" };

/**
 * What gives a page threads (shared memory): by the first two in a tab of its own, in every browser; by the third in a
 * frame of a page that isn't isolated itself, in Chrome and Edge.
 */
export const THREADS = {
	"Cross-Origin-Opener-Policy": "same-origin",
	"Cross-Origin-Embedder-Policy": "require-corp",
	"Document-Isolation-Policy": "isolate-and-require-corp",
	"Cross-Origin-Resource-Policy": "same-origin",
};

/** The engine's file at `at`, `undefined` where there is none; `policy`: its page's CSP. */
export async function engineFile(at: string, policy: string) {
	if (!(await stat(at).catch(() => undefined))?.isFile()) return undefined;
	// Inline bytes get a sandbox of Chord's, where no script runs: the page is an html answer.
	if (extname(at) === ".html") {
		const headers = { ...THREADS, "Content-Security-Policy": policy, "X-Frame-Options": "SAMEORIGIN" };
		return { kind: "html", body: await readFile(at, "utf8"), headers } as const;
	}
	// A thread's script has a policy of its own: the page's.
	const own: Readonly<Record<string, string>> = extname(at) === ".js" ? { "Content-Security-Policy": policy } : {};
	return fileInParts(at, { ...FOR_GOOD, ...own });
}

/** The file at `at`, in parts as they are asked for. */
export async function fileInParts(at: string, headers: Readonly<Record<string, string>>) {
	const { size } = await stat(at);
	return {
		kind: "bytes",
		mime: TYPES[extname(at)] ?? "application/octet-stream",
		size,
		ranges: true,
		headers: { ...THREADS, ...headers },
		read: async (offset: number, length: number) => {
			const reading = await open(at);
			try {
				const bytes = new Uint8Array(length);
				const { bytesRead } = await reading.read(bytes, 0, length, offset);
				return bytes.subarray(0, bytesRead);
			} finally {
				await reading.close();
			}
		},
	} as const;
}

/** An engine page's CSP: everything from `folder` alone. */
export function pagePolicy(folder: string, framer: string | undefined): string {
	return [
		"default-src 'none'",
		`script-src ${folder} 'unsafe-inline' 'wasm-unsafe-eval' blob:`,
		`worker-src ${folder} blob:`,
		`style-src ${folder} 'unsafe-inline'`,
		`img-src ${folder} data: blob:`,
		`font-src ${folder}`,
		"media-src blob:",
		"base-uri 'none'",
		"form-action 'none'",
		`connect-src ${folder} blob: data:`,
		`frame-ancestors 'self'${framer === undefined ? "" : ` ${framer}`}`,
	].join("; ");
}

// GET for addresses agents and pages choose: http(s) only, redirects followed by hand, and no address that isn't
// public, since this server also reaches private services. The check is the socket's own lookup, so a name can't change
// between the two. Adapted from pi-roam-web's `fetch/net.ts` (MIT, see README.md).

import { lookup } from "node:dns";
import { request as http, type IncomingMessage } from "node:http";
import { request as https } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

const TIMEOUT_MS = 20_000;
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 5;
/** A browser's: some sites refuse any other. */
const USER_AGENT =
	"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

/** Private, loopback, link-local, shared (Tailscale's), reserved and tunnelling ranges; mapped IPv4 follows IPv4's. */
const NOT_PUBLIC = new BlockList();
for (const range of [
	"0.0.0.0/8",
	"10.0.0.0/8",
	"100.64.0.0/10",
	"127.0.0.0/8",
	"169.254.0.0/16",
	"172.16.0.0/12",
	"192.0.0.0/24",
	"192.0.2.0/24",
	"192.88.99.0/24",
	"192.168.0.0/16",
	"198.18.0.0/15",
	"198.51.100.0/24",
	"203.0.113.0/24",
	"224.0.0.0/4",
	"240.0.0.0/4",
	"::/96",
	"64:ff9b::/96",
	"64:ff9b:1::/48",
	"100::/64",
	"2001::/32",
	"2001:db8::/32",
	"2002::/16",
	"fc00::/7",
	"fe80::/10",
	"fec0::/10",
	"ff00::/8",
]) {
	const [address, bits] = range.split("/") as [string, string];
	NOT_PUBLIC.addSubnet(address, Number(bits), address.includes(":") ? "ipv6" : "ipv4");
}

export const isPublicIp = (address: string): boolean =>
	!NOT_PUBLIC.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");

/** An address the tool won't read: a private one, or no web address at all. Nobody else is asked for it. */
export class RefusedAddress extends Error {}

const privateHost = (host: string) => new RefusedAddress(`${host} is not a public address, and only those are read.`);

const publicLookup: LookupFunction = (hostname, options, callback) => {
	lookup(hostname, { ...options, all: true }, (error, addresses) => {
		if (error) return callback(error, "");
		if (addresses.some(({ address }) => !isPublicIp(address))) return callback(privateHost(hostname), "");
		if (options.all) return callback(null, addresses);
		callback(null, addresses[0]!.address, addresses[0]!.family);
	});
};

export type Fetched = {
	/** After redirects. */
	readonly url: string;
	/** The `content-type` header, lower case. */
	readonly type: string;
	readonly body: Buffer;
};

export type GetOptions = {
	readonly signal?: AbortSignal | undefined;
	/** For tests, whose pages are on this machine. */
	readonly allowPrivate?: boolean;
};

/** `address` as one to read: http(s), without credentials; a fragment never reaches a server. */
export function webUrl(address: string): URL {
	const url = URL.parse(address.trim());
	if (url === null || !["http:", "https:"].includes(url.protocol) || url.username || url.password)
		throw new RefusedAddress(`${JSON.stringify(address)} is no plain http(s) address.`);
	url.hash = "";
	return url;
}

export async function getPublic(address: URL, { signal, allowPrivate = false }: GetOptions = {}): Promise<Fetched> {
	const timeout = AbortSignal.timeout(TIMEOUT_MS);
	const abort = signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
	let url = address;
	for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
		const response = await send(url, allowPrivate, abort);
		const { statusCode = 0, headers } = response;
		if (statusCode >= 300 && statusCode < 400 && headers.location !== undefined) {
			response.destroy();
			url = webUrl(new URL(headers.location, url).href);
			continue;
		}
		if (statusCode < 200 || statusCode >= 300) {
			response.destroy();
			throw new Error(`${url.href} answered HTTP ${statusCode}.`);
		}
		return { url: url.href, type: (headers["content-type"] ?? "").toLowerCase(), body: await read(response) };
	}
	throw new Error(`${address.href} redirects more than ${MAX_REDIRECTS} times.`);
}

function send(url: URL, allowPrivate: boolean, signal: AbortSignal): Promise<IncomingMessage> {
	// A literal address is never looked up.
	const host = url.hostname.replace(/^\[|\]$/g, "");
	if (!allowPrivate && isIP(host) !== 0 && !isPublicIp(host)) throw privateHost(host);
	const { promise, resolve, reject } = Promise.withResolvers<IncomingMessage>();
	(url.protocol === "https:" ? https : http)(url, {
		signal,
		// A pooled socket would skip the lookup.
		agent: false,
		...(allowPrivate ? {} : { lookup: publicLookup }),
		headers: {
			"user-agent": USER_AGENT,
			accept: "text/html,application/xhtml+xml,text/*;q=0.9,*/*;q=0.8",
			"accept-language": "en-US,en;q=0.9",
			"accept-encoding": "gzip, deflate, br",
		},
	})
		.on("response", resolve)
		.on("error", reject)
		.end();
	return promise;
}

async function read(response: IncomingMessage): Promise<Buffer> {
	const decoders = { gzip: createGunzip, deflate: createInflate, br: createBrotliDecompress };
	const encoding = response.headers["content-encoding"] as keyof typeof decoders | undefined;
	let stream: Readable = response;
	if (encoding !== undefined && decoders[encoding] !== undefined) {
		const decoder = decoders[encoding]();
		response.on("error", (error) => decoder.destroy(error));
		stream = response.pipe(decoder);
	}
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of stream) {
		size += chunk.length;
		if (size > MAX_BYTES) {
			response.destroy();
			throw new Error(`The page is larger than ${MAX_BYTES / 1024 / 1024} MB.`);
		}
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}

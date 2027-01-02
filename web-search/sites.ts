// Sites that give a plain request nothing, each read through a service that has its public pages.

import { RefusedAddress } from "./public-get.ts";

const TIMEOUT_MS = 15_000;
const FXTWITTER = "https://api.fxtwitter.com";

/** A video's own address, without what else its link said; `undefined`: no video. */
export function videoOf(url: URL): string | undefined {
	const host = url.hostname.replace(/^(www|m|music)\./, "");
	const id =
		host === "youtu.be"
			? url.pathname.slice(1)
			: host === "youtube.com"
				? (url.searchParams.get("v") ?? /^\/(?:shorts|live|embed)\/([^/]+)/.exec(url.pathname)?.[1] ?? "")
				: "";
	return /^[\w-]{11}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : undefined;
}

type Tweet = {
	readonly url: string;
	readonly text: string;
	readonly created_at?: string;
	readonly author: { readonly name: string; readonly screen_name: string };
	readonly likes?: number;
	readonly retweets?: number;
	readonly replies?: number;
	readonly replying_to?: string | null;
	readonly replying_to_status?: string | null;
	readonly quote?: Tweet;
	readonly media?: {
		readonly all?: readonly { readonly type: string; readonly url: string; readonly altText?: string }[];
	};
	readonly article?: { readonly title?: string; readonly preview_text?: string };
};

/** A post on X by its id, from FxTwitter, which shows public posts without an account; `undefined`: no such address. */
export async function readPost(url: URL, signal: AbortSignal | undefined) {
	if (!/^(www\.|mobile\.)?(x|twitter)\.com$/.test(url.hostname)) return undefined;
	const id = /^\/[^/]+\/status\/(\d+)/.exec(url.pathname)?.[1];
	if (id === undefined)
		throw new RefusedAddress(
			"X shows only single posts without an account: give a post's address (…/status/<number>).",
		);
	const timeout = AbortSignal.timeout(TIMEOUT_MS);
	const response = await fetch(`${FXTWITTER}/i/status/${id}`, {
		headers: { "user-agent": "pi-roam-web-search" },
		signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
	});
	const { tweet, message } = (await response.json().catch(() => ({}))) as { tweet?: Tweet; message?: string };
	if (tweet === undefined) throw new Error(`The post can't be read: ${message ?? `HTTP ${response.status}`}.`);
	return { url: tweet.url, title: `${tweet.author.name} (@${tweet.author.screen_name}) on X`, text: postText(tweet) };
}

function postText(tweet: Tweet): string {
	const { text, created_at, likes, retweets, replies, replying_to, replying_to_status, quote, media, article } = tweet;
	const counts = [
		likes === undefined ? "" : `${likes} likes`,
		retweets === undefined ? "" : `${retweets} reposts`,
		replies === undefined ? "" : `${replies} replies`,
	].filter((part) => part !== "");
	return [
		[created_at ?? "", ...counts].filter((part) => part !== "").join(" · "),
		replying_to && replying_to_status ? `In reply to https://x.com/${replying_to}/status/${replying_to_status}` : "",
		text,
		article?.title === undefined ? "" : `Article: ${article.title}\n${article.preview_text ?? ""}`,
		...(media?.all ?? []).map(({ type, url, altText }) => `[${type}${altText ? `: ${altText}` : ""}] ${url}`),
		quote === undefined
			? ""
			: `Quotes ${quote.author.name} (@${quote.author.screen_name}), ${quote.url}:\n> ${quote.text.replace(/\n/g, "\n> ")}`,
	]
		.filter((part) => part !== "")
		.join("\n\n");
}

/** What an agent should know of a site nobody here can read. */
export function hintFor(url: URL): string {
	if (!/(^|\.)(reddit\.com|redd\.it)$/.test(url.hostname)) return "";
	return " Reddit shows its pages to signed-in people only, so other links there fail too: use what WebSearch says of them (allowed_domains: reddit.com) or another source.";
}

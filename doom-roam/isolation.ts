// Isolating the Pi's own page, for a browser that asked for it (`ISOLATE_COOKIE`). A frame gets threads only in an
// isolated page; Chrome and Edge isolate the frame alone (`Document-Isolation-Policy`), Firefox only the whole page.
// Isolated, a page can't show frames of other sites that don't agree to it, nor talk to pop-ups of theirs: so it is one
// browser's choice, never everyone's. `credentialless` still lets pictures and scripts of other sites load, without
// their cookies.

/** Whether the request's `Cookie` header asks for it. */
export function asksIsolation(cookies: string | null, name: string): boolean {
	return cookies?.split(";").some((cookie) => cookie.trim() === `${name}=1`) ?? false;
}

export const ISOLATED_PAGE = {
	"Cross-Origin-Opener-Policy": "same-origin",
	"Cross-Origin-Embedder-Policy": "credentialless",
} as const;

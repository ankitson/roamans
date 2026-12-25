// Which files of `site/` the page may be served: a path below it, plain segments only.

const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/** The file `path` names below `site/`; none for a path that isn't one. */
export function siteFile(path: string): string | undefined {
	const segments = path.split("/");
	return path.length <= 200 && segments.every((segment) => SEGMENT.test(segment)) ? path : undefined;
}

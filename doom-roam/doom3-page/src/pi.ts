// Pi: where the game's files are served, beside the page; upstream has them at the root of a server of its own.
export const gameUrl = (what: 'manifest' | 'file'): string => new URL(`game/${what}`, document.baseURI).href;

/** Upstream sends its errors to its server; here they stay in the console. */
export const noTrace = (_what: object): Promise<void> => Promise.resolve();

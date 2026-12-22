/** What a function needs of `fetch`, so tests can pass their own. */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

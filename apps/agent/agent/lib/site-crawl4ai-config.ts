export const SITE_CRAWL4AI = {
	timeoutMs: 30_000,
	responseBytes: 5 * 1024 * 1024,
	requestBytes: 10 * 1024 * 1024,
	documentBytes: 2 * 1024 * 1024,
	markdownBytes: 64 * 1024,
	rawPrefix: `<!--${"9f7c6e2a10b84d539ac401e5d8f67320".repeat(4)}-->`,
	concurrency: 3,
	tokenBytes: 4096,
	urlBytes: 2048,
	origin: /^http:\/\/(127\.0\.0\.1|\[::1\])(?::([1-9]\d{0,4}))?$/,
	refusal: "Crawl4AI is not configured safely.",
} as const;

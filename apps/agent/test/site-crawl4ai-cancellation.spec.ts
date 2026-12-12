import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { SITE_CRAWL4AI } from "../agent/lib/site-crawl4ai-config";
import { offlineCrawl4aiReaderAccess } from "../agent/lib/site-live-read";

const input = {
	fetchedUrl: "https://cancel.test/",
	html: "<p>Public site text</p>",
};
const reader = () =>
	offlineCrawl4aiReaderAccess({
		origin: "http://127.0.0.1:31999",
		token: "synthetic-crawl-token",
	});
function response() {
	const raw = SITE_CRAWL4AI.rawPrefix + input.html;
	return Response.json({
		success: true,
		results: [
			{
				success: true,
				url: `raw:${raw}`,
				html: raw,
				cleaned_html: input.html,
				markdown: { raw_markdown: "Public site text" },
				status_code: 200,
				error_message: "",
				redirected_url: null,
			},
		],
	});
}
afterEach(() => mock.restore());

it("refuses an already cancelled inline read without starting transport", async () => {
	const network = spyOn(globalThis, "fetch").mockResolvedValue(response());
	const result = await reader().processInline(input, {
		signal: AbortSignal.abort(),
	});
	expect(result.outcome).toBe("failed");
	expect(network).not.toHaveBeenCalled();
});

it("propagates caller cancellation into the in-flight inline transport", async () => {
	const caller = new AbortController();
	let cancelled = false;
	const network = spyOn(globalThis, "fetch").mockImplementation(
		async (_url, init) => {
			caller.abort();
			cancelled = init?.signal?.aborted ?? false;
			if (cancelled) throw new DOMException("Aborted", "AbortError");
			return response();
		},
	);
	const result = await reader().processInline(input, { signal: caller.signal });
	expect(result.outcome).toBe("failed");
	expect(cancelled).toBe(true);
	expect(network).toHaveBeenCalledTimes(1);
});

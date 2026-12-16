import { expect } from "bun:test";
import { readStaticSite } from "../agent/lib/site-static-reader";
import { siteStaticTransport } from "../agent/lib/site-static-transport";

export async function readDocumentFixture(
	input: string,
	options?: Parameters<typeof readStaticSite>[1],
) {
	expect.hasAssertions();
	const fetch = siteStaticTransport.fetch;
	siteStaticTransport.fetch = (url, init) =>
		init.resource === "robots"
			? Promise.resolve(new Response(null, { status: 404 }))
			: fetch(url, init);
	try {
		return await readStaticSite(input, options);
	} finally {
		siteStaticTransport.fetch = fetch;
	}
}

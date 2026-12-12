import { afterEach, expect, it } from "bun:test";
import { readStaticSite } from "../agent/lib/site-static-reader";
import { siteStaticTransport } from "../agent/lib/site-static-transport";
import { fakeStaticBudget } from "./site-static-budget-fixture";

fakeStaticBudget();
const original = { ...siteStaticTransport };
afterEach(() => Object.assign(siteStaticTransport, original));
it("admits a same-origin research page with fresh exact-path robots", async () => {
	const calls: string[] = [];
	siteStaticTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
	];
	siteStaticTransport.fetch = async (url, init) => {
		calls.push(`https://${init.tls?.serverName}${url.pathname}${url.search}`);
		return new Response(
			init.resource === "robots"
				? "User-agent: *\nDisallow: /pricing\nAllow: /pricing?public=1"
				: "Pricing is public.",
			{
				headers: {
					"content-type":
						init.resource === "robots" ? "text/plain" : "text/html",
				},
			},
		);
	};
	const options = { companyUrl: "https://company.com/" };
	expect(
		await readStaticSite("https://company.com/pricing?public=1", options),
	).toMatchObject({
		outcome: "read",
		finalUrl: "https://company.com/pricing?public=1",
	});
	expect(calls).toEqual([
		"https://company.com/robots.txt",
		"https://company.com/pricing?public=1",
	]);
	calls.length = 0;
	expect(
		await readStaticSite("https://company.com/pricing", options),
	).toMatchObject({ outcome: "refused", reason: "robots_disallowed" });
	expect(calls).toEqual(["https://company.com/robots.txt"]);
	calls.length = 0;
	expect(
		await readStaticSite("https://other.test/pricing", options),
	).toMatchObject({ outcome: "refused", reason: "target_invalid" });
	expect(calls).toEqual([]);
});

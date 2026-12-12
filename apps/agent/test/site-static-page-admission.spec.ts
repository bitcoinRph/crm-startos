import { afterEach, beforeEach, expect, it } from "bun:test";
import { readStaticSite } from "../agent/lib/site-static-reader";
import { siteStaticTransport } from "../agent/lib/site-static-transport";
import { fakeStaticBudget } from "./site-static-budget-fixture";

const budget = fakeStaticBudget();
const original = { ...siteStaticTransport };
const requests: string[] = [];
const lookups: string[] = [];

it("keeps exhausted robots budget pending with zero GETs", async () => {
	siteStaticTransport.reserve = async () => false;
	siteStaticTransport.fetch = async (url) => {
		requests.push(url.pathname);
		return new Response("unexpected");
	};
	const result = await readStaticSite("https://acme.com/");
	expect(result).toEqual({
		outcome: "refused",
		status: "PENDING",
		reason: "site_get_refused",
		retryable: false,
	});
	expect(requests).toEqual([]);
	expect(lookups).toEqual(["acme.com"]);
	expect(result).not.toHaveProperty("html");
});

beforeEach(() => {
	requests.length = 0;
	lookups.length = 0;
	siteStaticTransport.lookup = async (hostname) => {
		lookups.push(hostname);
		return [{ address: "93.184.216.34", family: 4 }];
	};
});
it("cancels robots before a late robots redirect or document GET", async () => {
	const controller = new AbortController();
	let cancelled = 0;
	let robotsSignal: AbortSignal | null | undefined;
	siteStaticTransport.fetch = async (url, init) => {
		requests.push(`${init.resource ?? "document"}:${url.pathname}`);
		robotsSignal = init.signal;
		controller.abort();
		await Bun.sleep(25);
		return new Response(
			new ReadableStream({
				cancel() {
					cancelled++;
				},
			}),
			{ status: 302, headers: { location: "/rules" } },
		);
	};
	const result = await readStaticSite("https://acme.com/", {
		signal: controller.signal,
	});
	await Bun.sleep(60);
	expect(requests).toEqual(["robots:/robots.txt"]);
	expect(robotsSignal?.aborted).toBe(true);
	expect(result).toEqual({
		outcome: "refused",
		status: "SKIPPED",
		reason: "cancelled",
		retryable: false,
	});
	expect(cancelled).toBe(1);
	expect(budget.reservations).toBe(1);
});

afterEach(() => Object.assign(siteStaticTransport, original));

function respondPage(
	robots: (count: number) => Response,
	document: (url: URL) => Response = () =>
		new Response("admitted", { headers: { "content-type": "text/html" } }),
) {
	let checks = 0;
	siteStaticTransport.fetch = async (url, init) => {
		requests.push(
			`${init.resource ?? "document"}:${url.pathname}${url.search}`,
		);
		return init.resource === "robots" ? robots(++checks) : document(url);
	};
}

function rules(text = "User-agent: *\nAllow: /") {
	return new Response(text, { headers: { "content-type": "text/plain" } });
}

it("charges each robots redirect before the single admitted document", async () => {
	respondPage((check) =>
		check === 1
			? new Response(null, { status: 302, headers: { location: "/rules" } })
			: rules(),
	);
	const result = await readStaticSite("https://acme.com/");
	expect(result).toEqual({
		outcome: "read",
		html: "admitted",
		finalUrl: "https://acme.com/",
		bytes: 8,
	});
	expect(requests).toEqual([
		"robots:/robots.txt",
		"robots:/rules",
		"document:/",
	]);
	expect(lookups).toEqual(Array(3).fill("acme.com"));
	expect(budget.reservations).toBe(3);
});

it("refuses between charged robots redirect hops without a page GET", async () => {
	let available = 1;
	siteStaticTransport.reserve = async () => available-- > 0;
	respondPage(
		() => new Response(null, { status: 302, headers: { location: "/rules" } }),
	);
	const result = await readStaticSite("https://acme.com/");
	expect(result).toEqual({
		outcome: "refused",
		status: "PENDING",
		reason: "site_get_refused",
		retryable: false,
	});
	expect(requests).toEqual(["robots:/robots.txt"]);
	expect(lookups).toHaveLength(2);
	expect(available).toBe(-1);
	expect(result).not.toHaveProperty("html");
});

it("shares the total deadline across fresh robots checks and document redirects", async () => {
	siteStaticTransport.fetch = async (url, init) => {
		requests.push(`${init.resource ?? "document"}:${url.pathname}`);
		if (init.resource === "robots") {
			await Bun.sleep(30);
			return rules();
		}
		return new Response(null, { status: 302, headers: { location: "/next" } });
	};
	const result = await readStaticSite("https://acme.com/", { timeoutMs: 50 });
	await Bun.sleep(80);
	expect(result).toEqual({
		outcome: "refused",
		status: "SKIPPED",
		reason: "deadline_exceeded",
		retryable: false,
	});
	expect(requests).toEqual([
		"robots:/robots.txt",
		"document:/",
		"robots:/robots.txt",
	]);
	expect(budget.reservations).toBe(3);
	expect(result).not.toHaveProperty("html");
});

it.each([
	["https://weibo.com/", "target_invalid"],
	["https://api.qq.com/", "target_invalid"],
	["https://127.0.0.1/", "target_invalid"],
])("rejects initial %s before robots DNS or GET", async (input, reason) => {
	respondPage(() => rules());
	const result = await readStaticSite(input);
	expect(result).toEqual({
		outcome: "refused",
		status: "SKIPPED",
		reason,
		retryable: false,
	});
	expect(requests).toEqual([]);
	expect(lookups).toEqual([]);
	expect(budget.reservations).toBe(0);
	expect(result).not.toHaveProperty("html");
});

it.each([
	["https://weibo.com/path", "redirect_refused"],
	["https://other.com/path", "redirect_refused"],
	["https://www.acme.com/path", "redirect_refused"],
	["https://127.0.0.1/path", "redirect_refused"],
])(
	"rejects document redirect %s before destination robots DNS or GET",
	async (location, reason) => {
		respondPage(
			() => rules(),
			() => new Response(null, { status: 302, headers: { location } }),
		);
		const result = await readStaticSite("https://acme.com/");
		expect(result).toEqual({
			outcome: "refused",
			status: "SKIPPED",
			reason,
			retryable: false,
		});
		expect(requests).toEqual(["robots:/robots.txt", "document:/"]);
		expect(lookups).toEqual(["acme.com", "acme.com"]);
		expect(budget.reservations).toBe(2);
		expect(result).not.toHaveProperty("html");
	},
);

it.each([
	"https://weibo.com/rules",
	"https://other.com/rules",
	"https://127.0.0.1/rules",
])(
	"rejects robots redirect %s before destination DNS or GET",
	async (location) => {
		respondPage(
			() => new Response(null, { status: 302, headers: { location } }),
		);
		const result = await readStaticSite("https://acme.com/");
		expect(result).toMatchObject({
			outcome: "refused",
			reason: "redirect_refused",
			retryable: false,
		});
		expect(requests).toEqual(["robots:/robots.txt"]);
		expect(lookups).toEqual(["acme.com"]);
		expect(budget.reservations).toBe(1);
		expect(result).not.toHaveProperty("html");
	},
);

it.each([false, true])(
	"checks exact redirect path and query with allow=%s",
	async (allow) => {
		respondPage(
			() =>
				rules(`User-agent: *\nDisallow: /private\nAllow: /private?public=1$`),
			(url) =>
				url.pathname === "/"
					? new Response(null, {
							status: 302,
							headers: { location: `/private?public=${allow ? 1 : 0}` },
						})
					: new Response("admitted", {
							headers: { "content-type": "text/html" },
						}),
		);
		const result = await readStaticSite("https://acme.com/");
		if (allow) {
			expect(result).toEqual({
				outcome: "read",
				html: "admitted",
				finalUrl: "https://acme.com/private?public=1",
				bytes: 8,
			});
			expect(requests).toEqual([
				"robots:/robots.txt",
				"document:/",
				"robots:/robots.txt",
				"document:/private?public=1",
			]);
			expect(lookups).toEqual(Array(4).fill("acme.com"));
			expect(budget.reservations).toBe(4);
		} else {
			expect(result).toEqual({
				outcome: "refused",
				status: "SKIPPED",
				reason: "robots_disallowed",
				retryable: false,
			});
			expect(requests).toEqual([
				"robots:/robots.txt",
				"document:/",
				"robots:/robots.txt",
			]);
			expect(lookups).toEqual(Array(3).fill("acme.com"));
			expect(budget.reservations).toBe(3);
			expect(result).not.toHaveProperty("html");
		}
	},
);

it("uses fresh robots rules after a document redirect", async () => {
	respondPage(
		(check) =>
			rules(
				check === 1
					? "User-agent: *\nAllow: /"
					: "User-agent: *\nDisallow: /next",
			),
		() => new Response(null, { status: 302, headers: { location: "/next" } }),
	);
	const result = await readStaticSite("https://acme.com/");
	expect(result).toMatchObject({ reason: "robots_disallowed" });
	expect(requests).toEqual([
		"robots:/robots.txt",
		"document:/",
		"robots:/robots.txt",
	]);
	expect(lookups).toHaveLength(3);
	expect(result).not.toHaveProperty("html");
});

it.each([404, 503])(
	"respects robots HTTP %s before any page GET",
	async (status) => {
		respondPage(() => new Response(null, { status }));
		const result = await readStaticSite("https://acme.com/");
		expect(result.outcome).toBe(status === 404 ? "read" : "refused");
		expect(requests).toEqual(
			status === 404
				? ["robots:/robots.txt", "document:/"]
				: ["robots:/robots.txt"],
		);
		expect(budget.reservations).toBe(status === 404 ? 2 : 1);
		if (status === 503) {
			expect(result).toEqual({
				outcome: "refused",
				status: "FAILED",
				reason: "robots_unreachable",
				retryable: true,
			});
			expect(result).not.toHaveProperty("html");
		}
	},
);

it("refuses unsupported robots content before document DNS", async () => {
	respondPage(
		() =>
			new Response("<html>not robots</html>", {
				headers: { "content-type": "text/html" },
			}),
	);
	const result = await readStaticSite("https://acme.com/");
	expect(result).toMatchObject({
		outcome: "refused",
		reason: "robots_unsupported",
		retryable: false,
	});
	expect(requests).toEqual(["robots:/robots.txt"]);
	expect(lookups).toHaveLength(1);
	expect(result).not.toHaveProperty("html");
});

it.each([0, 1, 2, 3])(
	"stops at budget boundary %s and permits a later fresh read",
	async (limit) => {
		let available: number = limit;
		let reservations = 0;
		siteStaticTransport.reserve = async () => {
			reservations++;
			return available-- > 0;
		};
		respondPage(
			() => rules(),
			(url) =>
				url.pathname === "/"
					? new Response(null, {
							status: 302,
							headers: { location: "/final?source=1" },
						})
					: new Response("admitted", {
							headers: { "content-type": "text/html" },
						}),
		);
		const result = await readStaticSite("https://acme.com/");
		expect(result).toEqual({
			outcome: "refused",
			status: "PENDING",
			reason: "site_get_refused",
			retryable: false,
		});
		expect(result).not.toHaveProperty("html");
		expect(requests).toEqual(
			["robots:/robots.txt", "document:/", "robots:/robots.txt"].slice(
				0,
				limit,
			),
		);
		expect(reservations).toBe(limit + 1);
		available = 4;
		requests.length = 0;
		const retried = await readStaticSite("https://acme.com/");
		expect(retried).toEqual({
			outcome: "read",
			html: "admitted",
			finalUrl: "https://acme.com/final?source=1",
			bytes: 8,
		});
		expect(requests).toEqual([
			"robots:/robots.txt",
			"document:/",
			"robots:/robots.txt",
			"document:/final?source=1",
		]);
	},
);

it("refuses robots-denied initial page before document DNS and GET", async () => {
	siteStaticTransport.fetch = async (url, init) => {
		requests.push(
			`${init.resource ?? "document"}:${url.pathname}${url.search}`,
		);
		return init.resource === "robots"
			? new Response("User-agent: *\nDisallow: /", {
					headers: { "content-type": "text/plain" },
				})
			: new Response("must not escape", {
					headers: { "content-type": "text/html" },
				});
	};
	const result = await readStaticSite("https://acme.com/");
	expect(requests).toEqual(["robots:/robots.txt"]);
	expect(lookups).toEqual(["acme.com"]);
	expect(result).toEqual({
		outcome: "refused",
		status: "SKIPPED",
		reason: "robots_disallowed",
		retryable: false,
	});
	expect(result).not.toHaveProperty("html");
	expect(budget.reservations).toBe(1);
});

it("keeps budget refusal pending without immediate retry between robots and page", async () => {
	let available = 1;
	siteStaticTransport.reserve = async () => available-- > 0;
	siteStaticTransport.fetch = async (url, init) => {
		requests.push(`${init.resource ?? "document"}:${url.pathname}`);
		return new Response("User-agent: *\nAllow: /", {
			headers: { "content-type": "text/plain" },
		});
	};
	const result = await readStaticSite("https://acme.com/");
	expect(result).toEqual({
		outcome: "refused",
		status: "PENDING",
		reason: "site_get_refused",
		retryable: false,
	});
	expect(result).not.toHaveProperty("html");
	expect(requests).toEqual(["robots:/robots.txt"]);
	expect(available).toBe(-1);
});

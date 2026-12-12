import { afterEach, beforeEach, expect, it } from "bun:test";
import * as robots from "../agent/lib/site-robots";
import { fakeStaticBudget } from "./site-static-budget-fixture";

const budget = fakeStaticBudget();

import {
	type StaticFetchInit,
	siteStaticTransport,
} from "../agent/lib/site-static-transport";
import { SITE_TARGET } from "../agent/lib/site-target-config";

const original = { ...siteStaticTransport };
const calls: { url: URL; init: StaticFetchInit }[] = [];
const lookups: string[] = [];

beforeEach(() => {
	calls.length = 0;
	lookups.length = 0;
	siteStaticTransport.lookup = async (host) => {
		lookups.push(host);
		return [{ address: "93.184.216.34", family: 4 }];
	};
	siteStaticTransport.fetch = async (url, init) => {
		calls.push({ url, init });
		return new Response("User-agent: *\nDisallow: /", {
			headers: { "content-type": "text/plain" },
		});
	};
});

afterEach(() => {
	Object.assign(siteStaticTransport, original);
});

it.each([
	["User-agent: *\nDisallow: /private", "/public", "allowed"],
	["User-agent: *\nDisallow: /\nAllow: /public", "/public", "allowed"],
	["User-agent: *\nDisallow: /same\nAllow: /same", "/same", "allowed"],
	["User-agent: Other\nDisallow: /", "/", "allowed"],
	["User-agent: *\nDisallow: /\nUser-agent: CRM\nAllow: /", "/", "allowed"],
	["User-agent: *\nDisallow: /Case", "/case", "allowed"],
	["Disallow: /", "/", "allowed"],
	["User-agent: *\nDisallow: /end$", "/ending", "allowed"],
	["User-agent: *\nDisallow: /*.pdf$", "/file.html", "allowed"],
	[
		"user-agent: crm\nDisallow: /other\nuser-agent: CRM\nAllow: /public",
		"/public",
		"allowed",
	],
	[
		"USER-AGENT: CRM\rDISALLOW: /private # note\rAllow: /public",
		"/private",
		"disallowed",
	],
	["User-agent: Other\nUser-agent: CRM\nDisallow: /", "/", "disallowed"],
	["User-agent: *\nDisallow: /*.pdf$", "/folder/file.pdf", "disallowed"],
	["User-agent: *\nDisallow: /caf%C3%A9", "/café", "disallowed"],
	["User-agent: *\nDisallow: /café", "/caf%c3%a9", "disallowed"],
	["User-agent: *\nDisallow: /foo", "/%66oo", "disallowed"],
	["User-agent: *\nDisallow: /a%2Fb", "/a/b", "allowed"],
	["User-agent: *\nDisallow: /a?b=c", "/a?b=c", "disallowed"],
	["User-agent: *\nDisallow: /robots.txt", "/robots.txt", "allowed"],
	["<html>not robots</html>", "/", "unsupported"],
	["User-agent: *\nDisallow /private", "/private", "unsupported"],
	["User-agent: *\nDisallow: /bad%xx", "/", "unsupported"],
	["User-agent: *\nDisallow: private", "/", "unsupported"],
	["User-agent: *\nDisallow: /a\u0000", "/", "unsupported"],
] as const)("evaluates robots rules: %s -> %s", (text, path, expected) => {
	expect(robots.evaluateSiteRobots(text, path)).toBe(expected);
});

it.each(["OtherBot2", "Other Bot", "OtherBot/2.1"])(
	"handles unrelated user-agent value %s without discarding wildcard rules",
	(agent) => {
		const text = `User-agent: ${agent}\nDisallow: /other\nUser-agent: *\nDisallow: /private`;
		expect(robots.evaluateSiteRobots(text, "/public")).toBe("allowed");
		expect(robots.evaluateSiteRobots(text, "/private")).toBe("disallowed");
	},
);

it.each(["CRM2", "CRM Bot", "CRM/1.0", "Other CRM", "* Other", "Other,CRM"])(
	"refuses ambiguous user-agent value %s",
	(agent) => {
		expect(
			robots.evaluateSiteRobots(`User-agent: ${agent}\nDisallow: /`, "/"),
		).toBe("unsupported");
	},
);

it("refuses robots text above the byte cap without truncation", () => {
	expect(
		robots.evaluateSiteRobots("#".repeat(SITE_TARGET.robotsBytes + 1), "/"),
	).toBe("unsupported");
});

it("refuses robots text above the line cap", () => {
	expect(
		robots.evaluateSiteRobots("\n".repeat(SITE_TARGET.robotsLines), "/"),
	).toBe("unsupported");
});

it("refuses excessive pattern work rather than guessing permission", () => {
	const pattern = `/*${"a".repeat(1000)}b$`;
	const text = `User-agent: *\n${`Disallow: ${pattern}\n`.repeat(100)}`;
	expect(robots.evaluateSiteRobots(text, `/${"a".repeat(2000)}`)).toBe(
		"unsupported",
	);
});

it.each(["weibo.com", "api.weibo.com"])(
	"blocks robots host %s before DNS or reservation",
	async (host) => {
		expect(
			await robots.inspectSiteRobots(new URL(`https://${host}/`)),
		).toMatchObject({ outcome: "refused", retryable: false });
		expect(lookups).toHaveLength(0);
		expect(calls).toHaveLength(0);
		expect(budget.reservations).toBe(0);
	},
);

it("refuses all-private robots DNS without reserving a GET", async () => {
	siteStaticTransport.lookup = async (host) => {
		lookups.push(host);
		return [{ address: "10.0.0.1", family: 4 }];
	};
	expect(
		await robots.inspectSiteRobots(new URL("https://acme.com/")),
	).toMatchObject({ reason: "address_not_public", retryable: false });
	expect(lookups).toEqual(["acme.com"]);
	expect(calls).toHaveLength(0);
	expect(budget.reservations).toBe(0);
});

it("reads robots through a checked pinned connection with an honest agent", async () => {
	expect(
		await robots.inspectSiteRobots?.(new URL("https://acme.com/")),
	).toEqual({
		outcome: "refused",
		status: "SKIPPED",
		reason: "robots_disallowed",
		retryable: false,
	});
	expect(calls).toHaveLength(1);
	expect(calls[0]?.url.href).toBe("https://93.184.216.34/robots.txt");
	expect(calls[0]?.init.redirect).toBe("manual");
	expect(calls[0]?.init.tls?.serverName).toBe("acme.com");
	expect(new Headers(calls[0]?.init.headers).get("user-agent")).toBe(
		SITE_TARGET.userAgent,
	);
	expect(lookups).toEqual(["acme.com"]);
});

it.each([400, 401, 403, 404, 410, 429])(
	"allows unavailable robots on HTTP %s",
	async (status) => {
		siteStaticTransport.fetch = async () =>
			new Response("User-agent: *\nDisallow: /", { status });
		expect(
			await robots.inspectSiteRobots(new URL("https://acme.com/")),
		).toEqual({ outcome: "allowed" });
	},
);

it.each([500, 502, 503, 504])(
	"reports robots HTTP %s as retryable failure",
	async (status) => {
		siteStaticTransport.fetch = async () => new Response("", { status });
		expect(
			await robots.inspectSiteRobots(new URL("https://acme.com/")),
		).toEqual({
			outcome: "refused",
			status: "FAILED",
			reason: "robots_unreachable",
			retryable: true,
		});
	},
);

it.each(["rejected", "empty"])(
	"reports %s DNS resolution as retryable without transport",
	async (answer) => {
		siteStaticTransport.lookup = async (host) => {
			lookups.push(host);
			if (answer === "rejected") throw new Error("temporary DNS failure");
			return [];
		};
		expect(
			await robots.inspectSiteRobots(new URL("https://acme.com/")),
		).toEqual({
			outcome: "refused",
			status: "FAILED",
			reason: "robots_unreachable",
			retryable: true,
		});
		expect(lookups).toEqual(["acme.com"]);
		expect(calls).toHaveLength(0);
	},
);

it("retries a vetted address after a robots transport error", async () => {
	siteStaticTransport.lookup = async (host) => {
		lookups.push(host);
		return [
			{ address: "93.184.216.34", family: 4 },
			{ address: "8.8.8.8", family: 4 },
		];
	};
	siteStaticTransport.fetch = async (url, init) => {
		calls.push({ url, init });
		if (calls.length === 1)
			throw Object.assign(new Error("connection reset"), {
				code: "ECONNRESET",
			});
		return new Response("User-agent: *\nDisallow: /private", {
			headers: { "content-type": "text/plain" },
		});
	};
	expect(await robots.inspectSiteRobots(new URL("https://acme.com/"))).toEqual({
		outcome: "allowed",
	});
	expect(calls.map((call) => call.url.hostname)).toEqual([
		"93.184.216.34",
		"8.8.8.8",
	]);
	expect(lookups).toEqual(["acme.com"]);
});

it("keeps certificate failure distinct and never retries HTTP", async () => {
	siteStaticTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
		{ address: "8.8.8.8", family: 4 },
	];
	siteStaticTransport.fetch = async (url, init) => {
		calls.push({ url, init });
		throw Object.assign(new Error("test certificate"), {
			code: "CERT_HAS_EXPIRED",
		});
	};
	expect(await robots.inspectSiteRobots(new URL("https://acme.com/"))).toEqual({
		outcome: "refused",
		status: "SKIPPED",
		reason: "certificate_invalid",
		retryable: false,
	});
	expect(calls).toHaveLength(1);
	expect(calls[0]?.url.protocol).toBe("https:");
});

it.each([
	"https://weibo.com/robots.txt",
	"https://sub.weibo.com./robots.txt",
	"https://ｗｅｉｂｏ.com/robots.txt",
	"https://acme.com.evil.com/robots.txt",
	"https://other.com/robots.txt",
	"https://127.0.0.1/robots.txt",
	"https://[::1]/robots.txt",
	"http://acme.com/robots.txt",
	"https://user@acme.com/robots.txt",
])(
	"refuses a redirect before destination DNS or transport: %s",
	async (location) => {
		siteStaticTransport.fetch = async (url, init) => {
			calls.push({ url, init });
			return new Response(null, {
				status: 302,
				headers: { location: new URL(location).href },
			});
		};
		const result = await robots.inspectSiteRobots(new URL("https://acme.com/"));
		expect(result).toMatchObject({
			outcome: "refused",
			status: "SKIPPED",
			retryable: false,
		});
		expect(calls).toHaveLength(1);
		expect(lookups).toEqual(["acme.com"]);
		expect(budget.reservations).toBe(1);
	},
);

it("classifies malformed robots redirect locations as final invalid", async () => {
	siteStaticTransport.fetch = async (url, init) => {
		calls.push({ url, init });
		return new Response(null, {
			status: 302,
			headers: { location: "https://[" },
		});
	};
	expect(await robots.inspectSiteRobots(new URL("https://acme.com/"))).toEqual({
		outcome: "refused",
		status: "SKIPPED",
		reason: "robots_redirect_invalid",
		retryable: false,
	});
	expect(lookups).toEqual(["acme.com"]);
	expect(calls).toHaveLength(1);
});

it("evaluates same-origin robots redirects against the original company path", async () => {
	siteStaticTransport.fetch = async (url, init) => {
		calls.push({ url, init });
		return calls.length === 1
			? new Response(null, { status: 302, headers: { location: "/policy" } })
			: new Response("User-agent: *\nDisallow: /private", {
					headers: { "content-type": "text/plain" },
				});
	};
	expect(
		await robots.inspectSiteRobots(new URL("https://acme.com/private")),
	).toMatchObject({
		outcome: "refused",
		reason: "robots_disallowed",
	});
	expect(calls.map((call) => call.url.pathname)).toEqual([
		"/robots.txt",
		"/policy",
	]);
});

it("refuses robots redirect overflow at the configured cap", async () => {
	siteStaticTransport.fetch = async (url, init) => {
		calls.push({ url, init });
		return new Response(null, { status: 302, headers: { location: "/loop" } });
	};
	expect(
		await robots.inspectSiteRobots(new URL("https://acme.com/")),
	).toMatchObject({
		outcome: "refused",
		status: "SKIPPED",
		reason: "robots_redirect_limit",
		retryable: false,
	});
	expect(calls).toHaveLength(SITE_TARGET.robotsRedirects + 1);
});

it.each(["fetch", "dns", "body"])(
	"caps the total robots deadline during %s",
	async (stage) => {
		let signal: AbortSignal | null | undefined;
		if (stage === "dns")
			siteStaticTransport.lookup = async () => new Promise(() => {});
		else
			siteStaticTransport.fetch = async (_url, init) => {
				signal = init.signal;
				return stage === "fetch"
					? new Promise<Response>(() => {})
					: new Response(
							new ReadableStream({
								pull() {
									return new Promise(() => {});
								},
							}),
							{ headers: { "content-type": "text/plain" } },
						);
			};
		const result = await Promise.race([
			robots.inspectSiteRobots(new URL("https://acme.com/"), 10),
			new Promise((resolve) =>
				setTimeout(() => resolve("TEST_DEADLINE_EXCEEDED"), 100),
			),
		]);
		expect(result).toEqual({
			outcome: "refused",
			status: "SKIPPED",
			reason: "robots_unreachable",
			retryable: false,
		});
		if (stage !== "dns") expect(signal?.aborted).toBe(true);
	},
);

it("rejects an oversized streamed robots body and cancels it", async () => {
	let cancelled = false;
	siteStaticTransport.fetch = async () =>
		new Response(
			new ReadableStream({
				start(controller) {
					controller.enqueue(new Uint8Array(SITE_TARGET.robotsBytes + 1));
				},
				cancel() {
					cancelled = true;
				},
			}),
			{ headers: { "content-type": "text/plain" } },
		);
	expect(
		await Promise.race([
			robots.inspectSiteRobots(new URL("https://acme.com/"), 10),
			new Promise((resolve) =>
				setTimeout(() => resolve("TEST_DEADLINE_EXCEEDED"), 100),
			),
		]),
	).toMatchObject({
		outcome: "refused",
		status: "SKIPPED",
		reason: "robots_limit",
		retryable: false,
	});
	expect(cancelled).toBe(true);
});

it("rejects invalid UTF-8 even inside a robots comment", async () => {
	siteStaticTransport.fetch = async () =>
		new Response(new Uint8Array([35, 32, 255]), {
			headers: { "content-type": "text/plain" },
		});
	expect(
		await robots.inspectSiteRobots(new URL("https://acme.com/")),
	).toMatchObject({
		outcome: "refused",
		status: "SKIPPED",
		reason: "robots_unsupported",
		retryable: false,
	});
});

it.each(["10.0.0.1", "192.0.2.1", "::1", "2001:db8::1", "::ffff:8.8.8.8"])(
	"checks every DNS answer before transport: %s",
	async (address) => {
		siteStaticTransport.lookup = async () => [
			{ address: "93.184.216.34", family: 4 },
			{ address, family: address.includes(":") ? 6 : 4 },
		];
		expect(
			await robots.inspectSiteRobots(new URL("https://acme.com/")),
		).toMatchObject({
			outcome: "refused",
			status: "SKIPPED",
			reason: "address_not_public",
			retryable: false,
		});
		expect(calls).toHaveLength(0);
		expect(budget.reservations).toBe(0);
	},
);

it("rechecks same-origin DNS before each robots redirect hop", async () => {
	siteStaticTransport.lookup = async (host) => {
		lookups.push(host);
		return [
			{
				address: lookups.length === 1 ? "93.184.216.34" : "10.0.0.1",
				family: 4,
			},
		];
	};
	siteStaticTransport.fetch = async (url, init) => {
		calls.push({ url, init });
		return new Response(null, {
			status: 302,
			headers: { location: "/policy" },
		});
	};
	expect(
		await robots.inspectSiteRobots(new URL("https://acme.com/")),
	).toMatchObject({ reason: "address_not_public" });
	expect(calls).toHaveLength(1);
	expect(lookups).toEqual(["acme.com", "acme.com"]);
});

it.each(["file:///robots.txt", "data:text/plain,hello"])(
	"refuses a non-HTTPS robots origin without throwing: %s",
	async (input) => {
		expect(await robots.inspectSiteRobots(new URL(input))).toMatchObject({
			outcome: "refused",
			status: "SKIPPED",
		});
		expect(lookups).toHaveLength(0);
		expect(calls).toHaveLength(0);
	},
);

it("merges a disallow from a later matching product group", () => {
	expect(
		robots.evaluateSiteRobots(
			"User-agent: CRM\nDisallow: /one\nUser-agent: crm\nDisallow: /two",
			"/two",
		),
	).toBe("disallowed");
});

it("uses the longer disallow instead of a shorter allow", () => {
	expect(
		robots.evaluateSiteRobots(
			"User-agent: *\nAllow: /\nDisallow: /private",
			"/private",
		),
	).toBe("disallowed");
});

it.each(["REQUEST_UNCERTAIN", "UNKNOWN_CODE", "DEADLINE_EXCEEDED"])(
	"does not advertise a robots scheduler retry for %s",
	async (code) => {
		siteStaticTransport.fetch = async (url, init) => {
			calls.push({ url, init });
			throw Object.assign(new Error("synthetic"), { code });
		};
		expect(
			await robots.inspectSiteRobots(new URL("https://acme.com/")),
		).toEqual({
			outcome: "refused",
			status: "SKIPPED",
			reason: "robots_unreachable",
			retryable: false,
		});
		expect(calls).toHaveLength(1);
	},
);

it.each([200, 404, 503, 302])(
	"refuses encoded robots before HTTP %s semantics",
	async (status) => {
		siteStaticTransport.fetch = async () =>
			new Response(null, {
				status,
				headers: { "content-encoding": "gzip", location: "/policy" },
			});
		expect(
			await robots.inspectSiteRobots(new URL("https://acme.com/")),
		).toEqual({
			outcome: "refused",
			status: "SKIPPED",
			reason: "robots_unsupported",
			retryable: false,
		});
	},
);
it.each([
	"text/html",
	"text/plain, text/plain",
	"text/plain; charset=iso-8859-1",
	"",
	"application/octet-stream",
])("refuses unsafe robots media %s", async (media) => {
	siteStaticTransport.fetch = async () =>
		new Response("User-agent: *\nAllow: /", {
			headers: { "content-type": media },
		});
	expect(await robots.inspectSiteRobots(new URL("https://acme.com/"))).toEqual({
		outcome: "refused",
		status: "SKIPPED",
		reason: "robots_unsupported",
		retryable: false,
	});
});
it.each([
	"CONTENT_ENCODING_REFUSED",
	"MEDIA_REFUSED",
	"ENCODING_INVALID",
	"BODY_TOO_LARGE",
])("maps native robots resource refusal %s", async (code) => {
	siteStaticTransport.fetch = async () => {
		throw Object.assign(new Error("synthetic"), { code });
	};
	expect(await robots.inspectSiteRobots(new URL("https://acme.com/"))).toEqual({
		outcome: "refused",
		status: "SKIPPED",
		reason: code === "BODY_TOO_LARGE" ? "robots_limit" : "robots_unsupported",
		retryable: false,
	});
});

it("obeys a root disallow rule", () => {
	expect(robots.evaluateSiteRobots?.("User-agent: *\nDisallow: /", "/")).toBe(
		"disallowed",
	);
});

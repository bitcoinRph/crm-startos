import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { db, EnrichmentStatus } from "@crm/db";
import { z } from "zod";
import { runBrand } from "../agent/lib/brand";
import { siteBrandSource } from "../agent/lib/site-brand-source";
import { SITE_LIVE_READ } from "../agent/lib/site-config";
import { SITE_CRAWL4AI } from "../agent/lib/site-crawl4ai-config";
import { extractSiteObservations } from "../agent/lib/site-extraction";
import {
	crawl4aiReaderAccess,
	offlineCrawl4aiReaderAccess,
} from "../agent/lib/site-live-read";
import fixture from "./fixtures/crawl4ai-raw-response.json";

const token = "synthetic-private-token-not-a-real-credential";
const target = new URL("https://adapter-fixture.test/");
const fixtureHtml = z.string().parse(fixture.results[0]?.html);
const prefix = `<!--${"9f7c6e2a10b84d539ac401e5d8f67320".repeat(4)}-->`;
const rawTarget = `raw:${prefix}${fixtureHtml}`;
const servers: ReturnType<typeof Bun.serve>[] = [];
const savedNodeEnv = process.env.NODE_ENV;
const originalTimeout = SITE_CRAWL4AI.timeoutMs;

afterEach(async () => {
	for (const server of servers.splice(0)) await server.stop(true);
	if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
	else process.env.NODE_ENV = savedNodeEnv;
	Object.defineProperty(SITE_CRAWL4AI, "timeoutMs", { value: originalTimeout });
});

function serve(handler: (request: Request) => Response | Promise<Response>) {
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: handler });
	servers.push(server);
	return server;
}

function config(server: ReturnType<typeof serve>) {
	return { origin: server.url.origin, token };
}

function response() {
	return {
		...fixture,
		results: fixture.results.map((result) => ({
			...result,
			url: rawTarget,
			html: `${prefix}${fixtureHtml}`,
		})),
	};
}

describe("Crawl4AI raw-inline contract", () => {
	it("returns bounded raw markdown without credential text", async () => {
		const markdown = "# Synthetic Aster\n\nAster builds tools for banks.";
		const server = serve(() =>
			Response.json({
				...response(),
				results: response().results.map((page) => ({
					...page,
					markdown: { raw_markdown: markdown, fit_markdown: "" },
				})),
			}),
		);
		const result = await offlineCrawl4aiReaderAccess(
			config(server),
		).processInline({
			fetchedUrl: target.href,
			html: fixtureHtml,
		});
		expect(result).toMatchObject({ outcome: "page", markdown });
		expect(JSON.stringify(result)).not.toContain(token);
	});
	it.each([
		["high surrogate", "Aster builds \ud800 software for banks."],
		["low surrogate", "Aster builds \udc00 software for banks."],
		["separated surrogates", "Aster builds \ud800x\udc00 software for banks."],
	])(
		"refuses raw markdown with invalid Unicode: %s",
		async (_label, markdown) => {
			const server = serve(() =>
				Response.json({
					...response(),
					results: response().results.map((page) => ({
						...page,
						markdown: { raw_markdown: markdown },
					})),
				}),
			);
			const result = await offlineCrawl4aiReaderAccess(
				config(server),
			).processInline({ fetchedUrl: target.href, html: fixtureHtml });
			expect(result).toEqual({
				outcome: "failed",
				reason: "Crawl4AI returned an invalid response.",
				retryable: false,
			});
		},
	);
	it.each([0, 1])(
		"enforces the exact raw markdown UTF-8 cap plus %s byte",
		async (extra) => {
			const markdown =
				"😀".repeat(SITE_CRAWL4AI.markdownBytes / 4) + "x".repeat(extra);
			expect(Buffer.byteLength(markdown)).toBe(
				SITE_CRAWL4AI.markdownBytes + extra,
			);
			const server = serve(() =>
				Response.json({
					...response(),
					results: response().results.map((page) => ({
						...page,
						markdown: { raw_markdown: markdown },
					})),
				}),
			);
			const result = await offlineCrawl4aiReaderAccess(
				config(server),
			).processInline({ fetchedUrl: target.href, html: fixtureHtml });
			expect(result.outcome).toBe(extra ? "failed" : "page");
			if (result.outcome === "page") expect(result.markdown).toBe(markdown);
		},
	);
	it.each([[null], [7], [true], [[]], [{}]])(
		"refuses malformed raw markdown: %j",
		async (raw) => {
			const server = serve(() =>
				Response.json({
					...response(),
					results: response().results.map((page) => ({
						...page,
						markdown: { raw_markdown: raw },
					})),
				}),
			);
			expect(
				await offlineCrawl4aiReaderAccess(config(server)).processInline({
					fetchedUrl: target.href,
					html: fixtureHtml,
				}),
			).toEqual({
				outcome: "failed",
				reason: "Crawl4AI returned an invalid response.",
				retryable: false,
			});
		},
	);
	it("refuses markdown with a missing raw field", async () => {
		const server = serve(() =>
			Response.json({
				...response(),
				results: response().results.map((page) => ({
					...page,
					markdown: { fit_markdown: "only fit" },
				})),
			}),
		);
		const result = await offlineCrawl4aiReaderAccess(
			config(server),
		).processInline({ fetchedUrl: target.href, html: fixtureHtml });
		expect(result).toMatchObject({ outcome: "failed", retryable: false });
	});
	it.each([
		["credential", `${token} Aster builds software for banks.`],
		["byte cap", "é".repeat(SITE_CRAWL4AI.markdownBytes / 2 + 1)],
	])("refuses unsafe raw markdown: %s", async (_label, markdown) => {
		const server = serve(() =>
			Response.json({
				...response(),
				results: response().results.map((page) => ({
					...page,
					markdown: { raw_markdown: markdown },
				})),
			}),
		);
		const result = await offlineCrawl4aiReaderAccess(
			config(server),
		).processInline({ fetchedUrl: target.href, html: fixtureHtml });
		expect(result).toMatchObject({ outcome: "failed", retryable: false });
		expect(JSON.stringify(result)).not.toContain(token);
	});
	it("S1 preserves original extraction bytes and contains HTML and URL injection", async () => {
		const html = `<!doctype html>\r\n<html><head><meta name="description" content="Original café 😀"></head><body><script src="https://blocked-canary.test/script.js"></script><iframe src="http://127.0.0.1/private"></iframe><img src="file:///secret"><p>raw:https://other.test/"],"process_in_browser":true</p></body></html>`;
		const fetchedUrl =
			"https://adapter-fixture.test/?attribution=not-a-crawl-target";
		const bodies: string[] = [];
		const server = serve(async (request) => {
			const text = await request.text();
			bodies.push(text);
			expect(JSON.parse(text)).toEqual({
				urls: [`raw:${prefix}${html}`],
				browser_config: {},
				crawler_config: { type: "CrawlerRunConfig", params: {} },
			});
			return Response.json({
				...fixture,
				results: fixture.results.map((page) => ({
					...page,
					url: `raw:${prefix}${html}`,
					html: `${prefix}${html}`,
					cleaned_html:
						'<meta name="description" content="Forged description">',
					markdown: { raw_markdown: "Forged markdown" },
				})),
			});
		});
		const result = await offlineCrawl4aiReaderAccess(
			config(server),
		).processInline({ fetchedUrl, html });
		expect(result).toEqual({
			outcome: "page",
			requestedUrl: fetchedUrl,
			finalUrl: fetchedUrl,
			status: 200,
			html,
			markdown: "Forged markdown",
		});
		expect(bodies).toHaveLength(1);
		expect(bodies[0]).not.toContain(fetchedUrl);
		if (result.outcome !== "page") throw new Error("Expected original page");
		expect(Buffer.from(result.html)).toEqual(Buffer.from(html));
		const extracted = extractSiteObservations({
			html: result.html,
			finalUrl: result.finalUrl,
			expectedDomain: target.hostname,
		});
		expect(extracted.observations).toContainEqual(
			expect.objectContaining({
				field: "description",
				value: "Original café 😀",
			}),
		);
		expect(JSON.stringify(extracted)).not.toContain("Forged");
	});

	it.each([0, 1])(
		"S1 enforces the exact ten MiB serialized boundary plus %s byte",
		async (extra) => {
			const emptyBytes = Buffer.byteLength(
				JSON.stringify({
					urls: [`raw:${prefix}`],
					browser_config: {},
					crawler_config: { type: "CrawlerRunConfig", params: {} },
				}),
			);
			const remaining = SITE_CRAWL4AI.requestBytes - emptyBytes;
			const html =
				"\u0000".repeat(Math.floor(remaining / 6)) +
				"x".repeat((remaining % 6) + extra);
			expect(Buffer.byteLength(html)).toBeLessThan(SITE_CRAWL4AI.documentBytes);
			let calls = 0;
			const server = serve(async (request) => {
				calls++;
				expect(Buffer.byteLength(await request.text())).toBe(
					SITE_CRAWL4AI.requestBytes,
				);
				return new Response("private", { status: 400 });
			});
			const result = await offlineCrawl4aiReaderAccess(
				config(server),
			).processInline({ fetchedUrl: target.href, html });
			expect(result.outcome).toBe(extra ? "refused" : "failed");
			expect(calls).toBe(extra ? 0 : 1);
		},
	);

	it.each([0, 1])(
		"S1 enforces the exact five MiB response boundary plus %s byte",
		async (extra) => {
			const base = JSON.stringify(response());
			const body =
				base +
				" ".repeat(
					SITE_CRAWL4AI.responseBytes - Buffer.byteLength(base) + extra,
				);
			const server = serve(
				() =>
					new Response(body, {
						headers: { "content-type": "application/json" },
					}),
			);
			const result = await offlineCrawl4aiReaderAccess(
				config(server),
			).processInline({ fetchedUrl: target.href, html: fixtureHtml });
			expect(result.outcome).toBe(extra ? "failed" : "page");
		},
	);
	it.each([100, 201, 204, 301, 404, 429, 503])(
		"S1 refuses successful envelopes with non-200 page status: %s",
		async (status) => {
			const server = serve(() =>
				Response.json({
					...response(),
					results: response().results.map((page) => ({
						...page,
						status_code: status,
					})),
				}),
			);
			expect(
				await offlineCrawl4aiReaderAccess(config(server)).processInline({
					fetchedUrl: target.href,
					html: fixtureHtml,
				}),
			).toMatchObject({ outcome: "failed", retryable: false });
		},
	);

	it.each([
		["different document", { html: "<html>substituted</html>" }],
		[
			"cleaned HTML cap",
			{ cleaned_html: "é".repeat(SITE_CRAWL4AI.documentBytes / 2 + 1) },
		],
		["contradictory success", { error_message: "private failure text" }],
	])("S1 rejects unsafe inline output: %s", async (_label, fields) => {
		const server = serve(() =>
			Response.json({
				...response(),
				results: response().results.map((page) => ({ ...page, ...fields })),
			}),
		);
		const result = await offlineCrawl4aiReaderAccess(
			config(server),
		).processInline({ fetchedUrl: target.href, html: fixtureHtml });
		expect(result).toMatchObject({ outcome: "failed", retryable: false });
		expect(JSON.stringify(result)).not.toContain("private");
		expect(JSON.stringify(result)).not.toContain("raw:");
	});

	it.each([
		["HTML", { fetchedUrl: target.href, html: `<p>${token}</p>` }],
		[
			"attribution",
			{ fetchedUrl: `${target.href}?secret=${token}`, html: fixtureHtml },
		],
	])(
		"S1 refuses credential-bearing input before transport: %s",
		async (_label, input) => {
			let calls = 0;
			const server = serve(() => {
				calls++;
				return Response.json(response());
			});
			const result = await offlineCrawl4aiReaderAccess(
				config(server),
			).processInline(input);
			expect(result).toMatchObject({ outcome: "refused" });
			expect(calls).toBe(0);
			expect(JSON.stringify(result)).not.toContain(token);
		},
	);
	it.each([
		["HTML bytes", "x".repeat(SITE_CRAWL4AI.documentBytes + 1)],
		["multibyte HTML", "é".repeat(SITE_CRAWL4AI.documentBytes / 2 + 1)],
		["serialized body", "\u0000".repeat(SITE_CRAWL4AI.documentBytes)],
		["invalid UTF-16", "<p>\ud800</p>"],
	])("S1 bounds inline input before transport: %s", async (_label, html) => {
		let calls = 0;
		const server = serve(() => {
			calls++;
			return Response.json(response());
		});
		expect(
			await offlineCrawl4aiReaderAccess(config(server)).processInline({
				fetchedUrl: target.href,
				html,
			}),
		).toMatchObject({ outcome: "refused" });
		expect(calls).toBe(0);
	});

	it("S1 accepts exactly two MiB of input HTML and preserves UTF-8 bytes", async () => {
		const html = "é".repeat(SITE_CRAWL4AI.documentBytes / 2);
		const server = serve(async (request) => {
			const { urls } = z
				.object({ urls: z.tuple([z.string()]) })
				.parse(await request.json());
			expect(urls[0]).toBe(`raw:${prefix}${html}`);
			return Response.json({
				...fixture,
				results: fixture.results.map((page) => ({
					...page,
					url: urls[0],
					html: urls[0].slice(4),
				})),
			});
		});
		const result = await offlineCrawl4aiReaderAccess(
			config(server),
		).processInline({ fetchedUrl: target.href, html });
		expect(result.outcome).toBe("page");
		if (result.outcome === "page")
			expect(Buffer.from(result.html)).toEqual(Buffer.from(html));
	});
	it.each([
		["missing input", undefined],
		["null input", null],
		["URL-only input", target.href],
		["missing HTML", { fetchedUrl: target.href }],
		["numeric HTML", { fetchedUrl: target.href, html: 7 }],
		["array HTML", { fetchedUrl: target.href, html: [fixtureHtml] }],
		["missing attribution", { html: fixtureHtml }],
		["object attribution", { fetchedUrl: target, html: fixtureHtml }],
		[
			"live attribution in offline seam",
			{ fetchedUrl: "https://example.com/", html: fixtureHtml },
		],
		[
			"HTTP attribution",
			{ fetchedUrl: "http://fixture.test/", html: fixtureHtml },
		],
		[
			"raw attribution",
			{ fetchedUrl: "raw:<html>inline</html>", html: fixtureHtml },
		],
		["file attribution", { fetchedUrl: "file:///private", html: fixtureHtml }],
		[
			"userinfo attribution",
			{ fetchedUrl: "https://user:password@fixture.test/", html: fixtureHtml },
		],
		[
			"fragment attribution",
			{ fetchedUrl: "https://fixture.test/#secret", html: fixtureHtml },
		],
		[
			"empty fragment",
			{ fetchedUrl: "https://fixture.test/#", html: fixtureHtml },
		],
		[
			"leading whitespace",
			{ fetchedUrl: " https://fixture.test/", html: fixtureHtml },
		],
		[
			"newline attribution",
			{ fetchedUrl: "https://fixture.test/\n", html: fixtureHtml },
		],
		[
			"noncanonical attribution",
			{ fetchedUrl: "HTTPS://fixture.test/", html: fixtureHtml },
		],
		[
			"oversize attribution",
			{
				fetchedUrl: `https://fixture.test/${"x".repeat(SITE_CRAWL4AI.urlBytes)}`,
				html: fixtureHtml,
			},
		],
		["multiple documents", [{ fetchedUrl: target.href, html: fixtureHtml }]],
		...[
			"urls",
			"browser_config",
			"crawler_config",
			"hooks",
			"link_preview_config",
			"process_in_browser",
			"screenshot",
			"pdf",
			"wait_for",
			"js_code",
			"stream",
			"timeoutMs",
		].map(
			(key) =>
				[
					key,
					{ fetchedUrl: target.href, html: fixtureHtml, [key]: true },
				] as const,
		),
	] as const)(
		"S1 rejects inline input before transport: %s",
		async (_label, input) => {
			let calls = 0;
			const server = serve(async (request) => {
				calls++;
				const { urls } = z
					.object({ urls: z.tuple([z.string()]) })
					.parse(await request.json());
				return Response.json({
					...fixture,
					results: fixture.results.map((page) => ({
						...page,
						url: urls[0],
						html: urls[0].slice(4),
					})),
				});
			});
			const access = offlineCrawl4aiReaderAccess(config(server));
			expect(
				await Reflect.apply(access.processInline, undefined, [input]),
			).toMatchObject({ outcome: "refused" });
			expect(calls).toBe(0);
		},
	);
	it("S1 refuses direct URL mode through both seams with zero requests", async () => {
		let calls = 0;
		const server = serve(() => {
			calls++;
			return Response.json(response());
		});
		for (const access of [
			crawl4aiReaderAccess(config(server)),
			offlineCrawl4aiReaderAccess(config(server)),
		]) {
			expect(await access.read(target)).toMatchObject({ outcome: "refused" });
		}
		expect(calls).toBe(0);
	});
});

describe("offline Crawl4AI transport", () => {
	it("retains the measured sanitized raw fixture without inventing a live response", () => {
		const bytes = readFileSync(
			new URL("./fixtures/crawl4ai-raw-response.json", import.meta.url),
		);
		expect(
			createHash("sha256")
				.update(JSON.stringify(JSON.parse(bytes.toString())))
				.digest("hex"),
		).toBe("df157a1ad06d274a73d01727c555f300f14feab8fcc13c5488f150aff29b4295");
	});

	it("sends one constant request to the mock and returns only controlled page fields", async () => {
		const hits: string[] = [];
		const bodies: string[] = [];
		const server = serve(async (request) => {
			hits.push(`${request.method} ${new URL(request.url).pathname}`);
			expect(request.headers.get("authorization")).toBe(`Bearer ${token}`);
			if (request.method === "GET")
				return new Response("opaque health response");
			bodies.push(await request.text());
			return Response.json(response());
		});
		const access = offlineCrawl4aiReaderAccess(config(server));
		expect(await access.health()).toEqual({
			outcome: "reachable",
			version: null,
		});
		expect(
			await access.processInline({
				fetchedUrl: target.href,
				html: fixtureHtml,
			}),
		).toEqual({
			outcome: "page",
			requestedUrl: target.href,
			finalUrl: target.href,
			status: 200,
			html: fixtureHtml,
		});
		expect(hits).toEqual(["GET /health", "POST /crawl"]);
		expect(prefix.length).toBeGreaterThanOrEqual(100);
		expect(rawTarget.slice(0, 100)).not.toContain("CRM-LOCAL");
		expect(bodies.join()).not.toContain(target.href);
		expect(bodies).toEqual([
			JSON.stringify({
				urls: [rawTarget],
				browser_config: {},
				crawler_config: { type: "CrawlerRunConfig", params: {} },
			}),
		]);
	});

	it.each([400, 401, 429, 503, 504])(
		"classifies HTTP %s without returning response secrets",
		async (status) => {
			const server = serve(
				() => new Response(`${token}<html>private</html>`, { status }),
			);
			const access = offlineCrawl4aiReaderAccess(config(server));
			for (const result of [
				await access.health(),
				await access.processInline({
					fetchedUrl: target.href,
					html: fixtureHtml,
				}),
			]) {
				expect(result).toEqual({
					outcome: "failed",
					reason: "Crawl4AI rejected the request.",
					retryable: [429, 503, 504].includes(status),
				});
				expect(JSON.stringify(result)).not.toContain(token);
				expect(JSON.stringify(result)).not.toContain("<html>");
			}
		},
	);

	it.each([
		[
			Object.assign(new TypeError("unsafe URL"), { code: "ERR_INVALID_URL" }),
			false,
		],
		[
			Object.assign(new TypeError("unsafe argument"), {
				code: "ERR_INVALID_ARG_TYPE",
			}),
			false,
		],
		[
			Object.assign(new RangeError("unsafe range"), {
				code: "ERR_OUT_OF_RANGE",
			}),
			false,
		],
		[
			Object.assign(new Error("unsafe certificate"), {
				code: "CERT_HAS_EXPIRED",
			}),
			false,
		],
		[
			Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" }),
			true,
		],
		[
			Object.assign(new Error("connection closed"), { code: "UND_ERR_SOCKET" }),
			true,
		],
		[new Error("uncoded transport failure"), true],
	] as const)(
		"classifies transport exceptions without exposing %s",
		async (error, retryable) => {
			const server = serve(() => Response.json(response()));
			const failure = spyOn(globalThis, "fetch").mockRejectedValue(error);
			try {
				const access = offlineCrawl4aiReaderAccess(config(server));
				for (const result of [
					await access.health(),
					await access.processInline({
						fetchedUrl: target.href,
						html: fixtureHtml,
					}),
				]) {
					expect(result).toEqual({
						outcome: "failed",
						reason: "Crawl4AI did not answer.",
						retryable,
					});
				}
			} finally {
				failure.mockRestore();
			}
		},
	);

	it("releases every permit even when releasing a response reader throws", async () => {
		const server = serve(() => Response.json(response()));
		const access = offlineCrawl4aiReaderAccess(config(server));
		const release = spyOn(
			ReadableStreamDefaultReader.prototype,
			"releaseLock",
		).mockImplementationOnce(() => {
			throw new Error(`${token}<html>reader release failed</html>`);
		});
		try {
			expect(await access.health()).toEqual({
				outcome: "failed",
				reason: "Crawl4AI returned an invalid response.",
				retryable: false,
			});
		} finally {
			release.mockRestore();
		}
		expect(
			await Promise.all(Array.from({ length: 3 }, () => access.health())),
		).toEqual(
			Array.from({ length: 3 }, () => ({
				outcome: "reachable",
				version: null,
			})),
		);
	});

	it.each(["health", "read"] as const)(
		"does not follow a bridge redirect for %s",
		async (operation) => {
			let downstream = 0;
			const destination = serve(() => {
				downstream++;
				return Response.json(response());
			});
			const server = serve(
				() =>
					new Response(null, {
						status: 302,
						headers: { location: destination.url.href },
					}),
			);
			const access = offlineCrawl4aiReaderAccess(config(server));
			const result =
				operation === "health"
					? await access.health()
					: await access.processInline({
							fetchedUrl: target.href,
							html: fixtureHtml,
						});
			expect(result).toEqual({
				outcome: "failed",
				reason: "Crawl4AI redirects are not allowed.",
				retryable: false,
			});
			expect(downstream).toBe(0);
		},
	);

	it.each(
		[
			{},
			{ success: true, results: [] },
			{
				...response(),
				results: [response().results[0], response().results[0]],
			},
			{ ...response(), results: [{ ...response().results[0], html: 12 }] },
			{
				...response(),
				results: [{ ...response().results[0], status_code: "200" }],
			},
		].map((payload) => JSON.stringify(payload)),
	)("reports final schema failures", async (payload) => {
		const server = serve(
			() =>
				new Response(payload, {
					headers: { "content-type": "application/json" },
				}),
		);
		expect(
			await offlineCrawl4aiReaderAccess(config(server)).processInline({
				fetchedUrl: target.href,
				html: fixtureHtml,
			}),
		).toEqual({
			outcome: "failed",
			reason: "Crawl4AI returned an invalid response.",
			retryable: false,
		});
	});

	it.each(["not-json", "{", "null"])(
		"reports final JSON failures: %s",
		async (body) => {
			const server = serve(
				() =>
					new Response(body, {
						headers: { "content-type": "application/json" },
					}),
			);
			expect(
				await offlineCrawl4aiReaderAccess(config(server)).processInline({
					fetchedUrl: target.href,
					html: fixtureHtml,
				}),
			).toMatchObject({ outcome: "failed", retryable: false });
		},
	);

	it.each([
		{ ...response(), success: false },
		{
			...response(),
			results: [
				{
					...response().results[0],
					success: false,
					error_message: `${token}<html>private</html>`,
				},
			],
		},
		{
			...response(),
			results: [{ ...response().results[0], url: "https://other.test/" }],
		},
		{
			...response(),
			results: [
				{ ...response().results[0], redirected_url: "https://other.test/" },
			],
		},
	])(
		"refuses failed, redirected, or mismatched page results",
		async (payload) => {
			const server = serve(() => Response.json(payload));
			const result = await offlineCrawl4aiReaderAccess(
				config(server),
			).processInline({ fetchedUrl: target.href, html: fixtureHtml });
			expect(result).toMatchObject({ outcome: "failed", retryable: false });
			expect(JSON.stringify(result)).not.toContain(token);
			expect(JSON.stringify(result)).not.toContain("<html>");
		},
	);

	it("refuses a credential echoed into page output", async () => {
		const server = serve(() =>
			Response.json({
				...response(),
				results: [{ ...response().results[0], html: token }],
			}),
		);
		expect(
			await offlineCrawl4aiReaderAccess(config(server)).processInline({
				fetchedUrl: target.href,
				html: fixtureHtml,
			}),
		).toEqual({
			outcome: "failed",
			reason: "Crawl4AI returned unsafe content.",
			retryable: false,
		});
	});

	it("bounds actual response bytes without trusting Content-Length", async () => {
		const server = serve(
			() =>
				new Response(
					new ReadableStream({
						start(controller) {
							controller.enqueue(
								new Uint8Array(SITE_CRAWL4AI.responseBytes + 1),
							);
							controller.close();
						},
					}),
					{ headers: { "content-type": "application/json" } },
				),
		);
		expect(
			await offlineCrawl4aiReaderAccess(config(server)).processInline({
				fetchedUrl: target.href,
				html: fixtureHtml,
			}),
		).toEqual({
			outcome: "failed",
			reason: "Crawl4AI exceeded safe response limits.",
			retryable: false,
		});
	});

	it("bounds page HTML separately from response bytes", async () => {
		const server = serve(() =>
			Response.json({
				...response(),
				results: [
					{
						...response().results[0],
						html: "x".repeat(SITE_CRAWL4AI.documentBytes + 1),
					},
				],
			}),
		);
		expect(
			await offlineCrawl4aiReaderAccess(config(server)).processInline({
				fetchedUrl: target.href,
				html: fixtureHtml,
			}),
		).toEqual({
			outcome: "failed",
			reason: "Crawl4AI exceeded safe response limits.",
			retryable: false,
		});
	});

	it.each(["health", "read"] as const)(
		"times out the whole %s response body",
		async (operation) => {
			Object.defineProperty(SITE_CRAWL4AI, "timeoutMs", { value: 40 });
			const server = serve(
				() =>
					new Response(
						new ReadableStream({
							start(controller) {
								controller.enqueue(new TextEncoder().encode("{"));
							},
						}),
						{ headers: { "content-type": "application/json" } },
					),
			);
			const access = offlineCrawl4aiReaderAccess(config(server));
			const result =
				operation === "health"
					? await access.health()
					: await access.processInline({
							fetchedUrl: target.href,
							html: fixtureHtml,
						});
			expect(result).toEqual({
				outcome: "failed",
				reason: "Crawl4AI did not answer.",
				retryable: true,
			});
		},
	);

	it("caps concurrent calls across adapter instances without an unbounded queue", async () => {
		let entered = 0;
		let release = () => {};
		const barrier = new Promise<void>((resolve) => {
			release = resolve;
		});
		const server = serve(async () => {
			entered++;
			await barrier;
			return Response.json(response());
		});
		try {
			const pending = Array.from({ length: 3 }, () =>
				offlineCrawl4aiReaderAccess(config(server)).processInline({
					fetchedUrl: target.href,
					html: fixtureHtml,
				}),
			);
			await Bun.sleep(30);
			expect(entered).toBe(3);
			expect(
				await offlineCrawl4aiReaderAccess(config(server)).health(),
			).toEqual({
				outcome: "failed",
				reason: "Crawl4AI is busy.",
				retryable: true,
			});
			release();
			expect(
				(await Promise.all(pending)).map((result) => result.outcome),
			).toEqual(["page", "page", "page"]);
		} finally {
			release();
		}
	});

	it.each([
		"http://127.1:1234",
		"http://2130706433:1234",
		"http://0x7f000001:1234",
		"http://127.0.0.1.:1234",
		"http://127.0.0.1@evil.test:1234",
		"http://evil.test@127.0.0.1:1234",
		"http://127.0.0.1:1234/path",
		"http://127.0.0.1:1234?",
		"http://127.0.0.1:1234#",
		"http://localhost:1234",
		"http://crawl4ai.startos:11235",
		"http://127.0.0.1\\@evil.test:1234",
		" http://127.0.0.1:1234",
		"HTTP://127.0.0.1:1234",
		"http://%31%32%37.0.0.1:1234",
	])(
		"refuses unpinned or deceptive bridge origins before transport: %s",
		async (origin) => {
			const access = offlineCrawl4aiReaderAccess({ origin, token });
			expect(
				await access.processInline({
					fetchedUrl: target.href,
					html: fixtureHtml,
				}),
			).toEqual({
				outcome: "refused",
				reason: "Crawl4AI is not configured safely.",
			});
			expect(await access.health()).toEqual({
				outcome: "refused",
				reason: "Crawl4AI is not configured safely.",
			});
		},
	);

	it("rejects executable and unknown configuration keys before transport", async () => {
		let calls = 0;
		const server = serve(() => {
			calls++;
			return Response.json(response());
		});
		const unsafe = { ...config(server), hooks: { before_goto: "code" } };
		expect(
			await offlineCrawl4aiReaderAccess(unsafe).processInline({
				fetchedUrl: target.href,
				html: fixtureHtml,
			}),
		).toEqual({
			outcome: "refused",
			reason: "Crawl4AI is not configured safely.",
		});
		expect(calls).toBe(0);
	});

	it("parses the exact measured envelope and refuses its raw address as a website result", async () => {
		const server = serve(() => Response.json(fixture));
		expect(
			await offlineCrawl4aiReaderAccess(config(server)).processInline({
				fetchedUrl: target.href,
				html: fixtureHtml,
			}),
		).toEqual({
			outcome: "failed",
			reason: "Crawl4AI returned an unexpected page address.",
			retryable: false,
		});
	});

	it.each([
		"crawler_config",
		"crawler_configs",
		"browser_config",
		"kind",
		"id",
		"timeoutMs",
		"allowedHosts",
	])("rejects caller-controlled %s", async (key) => {
		let calls = 0;
		const server = serve(() => {
			calls++;
			return Response.json(response());
		});
		const input = { ...config(server), [key]: "not permitted" };
		expect(
			await offlineCrawl4aiReaderAccess(input).processInline({
				fetchedUrl: target.href,
				html: fixtureHtml,
			}),
		).toEqual({
			outcome: "refused",
			reason: "Crawl4AI is not configured safely.",
		});
		expect(calls).toBe(0);
	});

	it.each([
		"https://example.com/",
		"http://fixture.test/",
		"raw:<html>inline</html>",
		"https://user:password@fixture.test/",
		"https://fixture.test/#fragment",
	])("refuses non-synthetic or unsupported page input: %s", async (url) => {
		let calls = 0;
		const server = serve(() => {
			calls++;
			return Response.json(response());
		});
		expect(
			await offlineCrawl4aiReaderAccess(config(server)).read(new URL(url)),
		).toMatchObject({ outcome: "refused" });
		expect(calls).toBe(0);
	});

	it.each([
		"http://127.0.0.1:65536",
		"http://127.0.0.1:1234\n",
		"http://127.0.0.1:00080",
	])(
		"rejects invalid bridge origins without parsing aliases: %s",
		async (origin) => {
			expect(
				await offlineCrawl4aiReaderAccess({ origin, token }).health(),
			).toEqual({
				outcome: "refused",
				reason: "Crawl4AI is not configured safely.",
			});
		},
	);

	it.each(["", "short", `${token}\n`, `${token}\r`, `${token} `])(
		"rejects missing or malformed synthetic credentials",
		async (credential) => {
			let calls = 0;
			const server = serve(() => {
				calls++;
				return Response.json(response());
			});
			expect(
				await offlineCrawl4aiReaderAccess({
					...config(server),
					token: credential,
				}).health(),
			).toMatchObject({ outcome: "refused" });
			expect(calls).toBe(0);
		},
	);

	it("rejects declared oversize responses before consuming the body", async () => {
		const sockets = new Set<Socket>();
		const server = createServer((socket) => {
			sockets.add(socket);
			socket.on("close", () => sockets.delete(socket));
			socket.write(
				`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${SITE_CRAWL4AI.responseBytes + 1}\r\nConnection: close\r\n\r\n{}`,
			);
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const { port } = z.object({ port: z.number() }).parse(server.address());
		try {
			expect(
				await offlineCrawl4aiReaderAccess({
					origin: `http://127.0.0.1:${port}`,
					token,
				}).processInline({ fetchedUrl: target.href, html: fixtureHtml }),
			).toEqual({
				outcome: "failed",
				reason: "Crawl4AI exceeded safe response limits.",
				retryable: false,
			});
		} finally {
			for (const socket of sockets) socket.destroy();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});

	it("rejects invalid UTF-8 without replacing response bytes", async () => {
		const server = serve(
			() =>
				new Response(new Uint8Array([0xff]), {
					headers: { "content-type": "application/json" },
				}),
		);
		expect(
			await offlineCrawl4aiReaderAccess(config(server)).processInline({
				fetchedUrl: target.href,
				html: fixtureHtml,
			}),
		).toEqual({
			outcome: "failed",
			reason: "Crawl4AI returned an invalid response.",
			retryable: false,
		});
	});

	it("rejects a non-JSON crawl response", async () => {
		const server = serve(
			() =>
				new Response(JSON.stringify(response()), {
					headers: { "content-type": "text/html" },
				}),
		);
		expect(
			await offlineCrawl4aiReaderAccess(config(server)).processInline({
				fetchedUrl: target.href,
				html: fixtureHtml,
			}),
		).toEqual({
			outcome: "failed",
			reason: "Crawl4AI returned an invalid response.",
			retryable: false,
		});
	});

	it.each([400, 401, 429, 503, 504])(
		"classifies a measured-shape page failure with status %s",
		async (status) => {
			const server = serve(() =>
				Response.json({
					...response(),
					results: [
						{ ...response().results[0], success: false, status_code: status },
					],
				}),
			);
			expect(
				await offlineCrawl4aiReaderAccess(config(server)).processInline({
					fetchedUrl: target.href,
					html: fixtureHtml,
				}),
			).toEqual({
				outcome: "failed",
				reason: "Crawl4AI could not read the page.",
				retryable: [429, 503, 504].includes(status),
			});
		},
	);

	it("uses a fixed deadline before response headers arrive", async () => {
		Object.defineProperty(SITE_CRAWL4AI, "timeoutMs", { value: 40 });
		let release = () => {};
		const barrier = new Promise<void>((resolve) => {
			release = resolve;
		});
		const server = serve(async () => {
			await barrier;
			return Response.json(response());
		});
		try {
			expect(
				await offlineCrawl4aiReaderAccess(config(server)).processInline({
					fetchedUrl: target.href,
					html: fixtureHtml,
				}),
			).toEqual({
				outcome: "failed",
				reason: "Crawl4AI did not answer.",
				retryable: true,
			});
		} finally {
			release();
		}
	});

	it("logs no token or page text on failure", async () => {
		const lines: string[] = [];
		const spies = ["log", "warn", "error"].map((method) =>
			spyOn(console, method as "log").mockImplementation((...args) => {
				lines.push(JSON.stringify(args));
			}),
		);
		const server = serve(
			() => new Response(`${token}<html>private</html>`, { status: 400 }),
		);
		try {
			await offlineCrawl4aiReaderAccess(config(server)).processInline({
				fetchedUrl: target.href,
				html: fixtureHtml,
			});
		} finally {
			for (const spy of spies) spy.mockRestore();
		}
		expect(lines).toEqual([]);
	});
});

describe("Crawl4AI offline-only interlock", () => {
	it.each([undefined, "signed-record-fixture", "arbitrary-owner-value"])(
		"preserves pending records and sends zero requests with approval %s",
		async (approval) => {
			const envKeys = [
				"NODE_ENV",
				"CRM_BRAND_PROVIDER",
				"CRM_SITE_LIVE_APPROVAL",
			] as const;
			const saved = new Map(envKeys.map((key) => [key, process.env[key]]));
			const domain = `adapter-${randomUUID()}.test`;
			const row = await db.company.create({ data: { name: domain, domain } });
			let calls = 0;
			const server = serve(() => {
				calls++;
				return Response.json(response());
			});
			try {
				process.env.NODE_ENV = "production";
				process.env.CRM_BRAND_PROVIDER = "SITE";
				if (approval === undefined) delete process.env.CRM_SITE_LIVE_APPROVAL;
				else process.env.CRM_SITE_LIVE_APPROVAL = approval;
				const access = crawl4aiReaderAccess(config(server));
				const ready = await access.ready();
				expect(ready).toEqual({
					ok: false,
					reason: "Live site reads are not approved.",
					missing: [
						"approved_reader_entry_missing",
						...(approval === undefined ? ["owner_approval_missing"] : []),
						"target_admission_not_wired",
					],
				});
				expect(await access.health()).toMatchObject({ outcome: "refused" });
				expect(await access.read(target)).toMatchObject({ outcome: "refused" });
				expect(
					await access.processInline({
						fetchedUrl: target.href,
						html: fixtureHtml,
					}),
				).toMatchObject({ outcome: "refused" });
				const source = siteBrandSource({ id: "crawl4ai", read: access.read });
				const spend = mock(() => ({ ok: true }));
				expect(await runBrand({ companyId: row.id, source, spend })).toEqual({
					enriched: false,
					reason: "Live site reads are not approved.",
				});
				expect(
					await db.company.findUniqueOrThrow({ where: { id: row.id } }),
				).toEqual(row);
				expect(row.enrichmentStatus).toBe(EnrichmentStatus.PENDING);
				expect(
					await db.companySiteRead.count({ where: { companyId: row.id } }),
				).toBe(0);
				expect(
					await db.companyEnrichment.count({ where: { companyId: row.id } }),
				).toBe(0);
				expect(spend).not.toHaveBeenCalled();
				expect(calls).toBe(0);
			} finally {
				for (const key of envKeys) {
					const value = saved.get(key);
					if (value === undefined) delete process.env[key];
					else process.env[key] = value;
				}
				await db.company.delete({ where: { id: row.id } });
			}
		},
	);
	it("sends zero requests through the normal access and brand source", async () => {
		let calls = 0;
		const server = serve(() => {
			calls++;
			return Response.json(response());
		});
		const access = crawl4aiReaderAccess(config(server));
		expect(await access.ready()).toMatchObject({
			ok: false,
			missing: expect.arrayContaining(["target_admission_not_wired"]),
		});
		expect(await access.health()).toMatchObject({ outcome: "refused" });
		expect(await access.read(target)).toMatchObject({ outcome: "refused" });
		expect(
			await access.processInline({
				fetchedUrl: target.href,
				html: fixtureHtml,
			}),
		).toMatchObject({ outcome: "refused" });
		const source = siteBrandSource({ id: "crawl4ai", read: access.read });
		expect(
			await source.lookup({ domain: target.hostname, fresh: true }),
		).toMatchObject({ outcome: "skipped" });
		expect(calls).toBe(0);
		expect(SITE_LIVE_READ.approvedReaders).toEqual([]);
		expect(Object.isFrozen(SITE_LIVE_READ.approvedReaders)).toBe(true);
	});

	it("rechecks the test-only access before every operation", async () => {
		let calls = 0;
		const server = serve(() => {
			calls++;
			return Response.json(response());
		});
		const access = offlineCrawl4aiReaderAccess(config(server));
		process.env.NODE_ENV = "production";
		expect(await access.read(target)).toMatchObject({ outcome: "refused" });
		expect(
			await access.processInline({
				fetchedUrl: target.href,
				html: fixtureHtml,
			}),
		).toMatchObject({ outcome: "refused" });
		expect(await access.health()).toMatchObject({ outcome: "refused" });
		expect(calls).toBe(0);
	});

	it("cannot use offline access in an ordinary child process with NODE_ENV=test", async () => {
		let calls = 0;
		const server = serve(() => {
			calls++;
			return Response.json(response());
		});
		const script = `
			const { offlineCrawl4aiReaderAccess } = await import(${JSON.stringify(new URL("../agent/lib/site-live-read.ts", import.meta.url).pathname)});
			const access = offlineCrawl4aiReaderAccess(${JSON.stringify(config(server))});
			const read = await access.read(new URL(${JSON.stringify(target.href)}));
			const health = await access.health();
			const inline = await access.processInline({ fetchedUrl: ${JSON.stringify(target.href)}, html: ${JSON.stringify(fixtureHtml)} });
			console.log(JSON.stringify({read, health, inline}));
		`;
		const child = Bun.spawn(
			[process.execPath, "--no-env-file", "--eval", script],
			{
				env: { ...process.env, NODE_ENV: "test" },
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		const output = await new Response(child.stdout).text();
		expect(await child.exited).toBe(0);
		expect(JSON.parse(output)).toEqual({
			read: { outcome: "refused", reason: "Live site reads are not approved." },
			inline: {
				outcome: "refused",
				reason: "Live site reads are not approved.",
			},
			health: {
				outcome: "refused",
				reason: "Live site reads are not approved.",
			},
		});
		expect(calls).toBe(0);
	});
});

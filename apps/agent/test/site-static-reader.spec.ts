import { afterEach, beforeEach, expect, it } from "bun:test";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { SITE_EXTRACTION } from "../agent/lib/site-config";
import {
	type StaticFetchInit,
	siteStaticTransport,
} from "../agent/lib/site-static-transport";
import { fakeStaticBudget } from "./site-static-budget-fixture";
import { readDocumentFixture } from "./site-static-document-fixture";
import { assertStaticRuntimeSandbox } from "./site-static-runtime-preflight";
import { workerFixture } from "./site-static-worker-fixture";

const budget = fakeStaticBudget();

if (process.env.S2C_REAL_RUNTIME === "1") assertStaticRuntimeSandbox();

const original = { ...siteStaticTransport };
const calls: { url: URL; init: StaticFetchInit }[] = [];
const lookups: string[] = [];
const html =
	'<html><script src="https://weibo.com/script"></script><img src="https://qq.com/image">é</html>';
const reader = { readStaticSite: readDocumentFixture };

function refused(reason: string, retryable = false) {
	return {
		outcome: "refused",
		status: retryable ? "FAILED" : "SKIPPED",
		reason,
		retryable,
	} as const;
}

beforeEach(() => {
	calls.length = 0;
	lookups.length = 0;
	siteStaticTransport.lookup = async (host) => {
		lookups.push(host);
		return [{ address: "93.184.216.34", family: 4 }];
	};
	siteStaticTransport.fetch = async (url, init) => {
		calls.push({ url, init });
		return new Response(html, {
			headers: { "content-type": "text/html; charset=utf-8" },
		});
	};
});

afterEach(() => Object.assign(siteStaticTransport, original));

it("returns bounded UTF-8 homepage HTML using one pinned document request", async () => {
	expect(await reader.readStaticSite("https://ACME.com")).toEqual({
		outcome: "read",
		html,
		finalUrl: "https://acme.com/",
		bytes: Buffer.byteLength(html),
	});
	expect(lookups).toEqual(["acme.com", "acme.com"]);
	expect(calls).toHaveLength(1);
	expect(calls[0]?.url.href).toBe("https://93.184.216.34/");
	expect(calls[0]?.init.tls).toEqual({ serverName: "acme.com" });
	expect(new Headers(calls[0]?.init.headers).get("host")).toBe("acme.com");
	expect(calls[0]?.init.redirect).toBe("manual");
	expect(calls[0]?.init.method).toBe("GET");
});

it.each([
	"acme.com",
	"http://acme.com/",
	"https://u:p@acme.com/",
	"https://acme.com:443/",
	"https://acme.com:8443/",
	"https://127.1/",
	"https://[2606:4700:4700::1111]/",
	"https://acme.com/path",
	"https://acme.com/?secret=value",
	"https://acme.com/#part",
	"https://acme.com./",
	"https://acme.com\\other",
	"https://%61cme.com/",
])("rejects invalid homepage %s before DNS", async (input) => {
	expect(await reader.readStaticSite(input)).toEqual(refused("target_invalid"));
	expect(lookups).toHaveLength(0);
	expect(calls).toHaveLength(0);
});

it.each([
	"weibo.com",
	"api.weibo.com",
	"qq.com",
	"wechat.com",
	"tiktok.com",
	"b23.tv",
	"sina.com.cn",
])("blocks %s before DNS", async (host) => {
	expect(await reader.readStaticSite(`https://${host}/`)).toEqual(
		refused("target_invalid"),
	);
	expect(lookups).toHaveLength(0);
	expect(calls).toHaveLength(0);
	expect(budget.reservations).toBe(0);
});

it.each([
	"127.0.0.1",
	"10.0.0.1",
	"169.254.169.254",
	"100.64.0.1",
	"192.0.2.1",
	"198.51.100.1",
	"203.0.113.1",
	"224.0.0.1",
	"::1",
	"fc00::1",
	"fe80::1",
	"::ffff:127.0.0.1",
	"64:ff9b::7f00:1",
	"2001:db8::1",
	"2002:7f00:1::",
	"3fff::1",
	"invalid",
])(
	"rejects mixed DNS answers containing %s before transport",
	async (address) => {
		siteStaticTransport.lookup = async (host) => {
			lookups.push(host);
			return [
				{ address: "93.184.216.34", family: 4 },
				{ address, family: address.includes(":") ? 6 : 4 },
			];
		};
		expect(await reader.readStaticSite("https://acme.com/")).toEqual(
			refused("address_not_public"),
		);
		expect(lookups).toEqual(["acme.com"]);
		expect(calls).toHaveLength(0);
		expect(budget.reservations).toBe(0);
	},
);

it("refuses an all-private DNS answer without reserving a GET", async () => {
	siteStaticTransport.lookup = async (host) => {
		lookups.push(host);
		return [{ address: "10.0.0.1", family: 4 }];
	};
	expect(await reader.readStaticSite("https://acme.com/")).toEqual(
		refused("address_not_public"),
	);
	expect(lookups).toEqual(["acme.com"]);
	expect(calls).toHaveLength(0);
	expect(budget.reservations).toBe(0);
});

function respond(status: number, location?: string) {
	let cancelled = 0;
	siteStaticTransport.fetch = async (url, init) => {
		calls.push({ url, init });
		return new Response(
			new ReadableStream({
				start(controller) {
					controller.enqueue(new Uint8Array([0]));
				},
				pull(controller) {
					controller.close();
				},
				cancel() {
					cancelled++;
				},
			}),
			{
				status,
				headers: location ? { location } : undefined,
			},
		);
	};
	return () => cancelled;
}

it.each([
	"https://weibo.com/path",
	"https://api.qq.com/",
	"https://www.acme.com/",
	"https://elsewhere.com/",
	"http://acme.com/",
	"https://u:p@acme.com/",
	"https://127.0.0.1/",
	"https://acme.com:443/",
	"https://acme.com:8443/",
	"https://acme.com./",
	"https://acme.com/#fragment",
	"https://acme.com/ space",
])("refuses redirect %s before destination DNS", async (location) => {
	const cancelled = respond(302, location);
	expect(await reader.readStaticSite("https://acme.com/")).toEqual(
		refused("redirect_refused"),
	);
	expect(lookups).toEqual(["acme.com", "acme.com"]);
	expect(calls).toHaveLength(1);
	expect(cancelled()).toBe(1);
	expect(budget.reservations).toBe(2);
});

it.each([301, 302, 303, 307, 308])(
	"follows same-origin HTTP %s and rechecks DNS",
	async (status) => {
		let cancelled = 0;
		siteStaticTransport.fetch = async (url, init) => {
			calls.push({ url, init });
			return calls.length === 1
				? new Response(
						new ReadableStream({
							start(controller) {
								controller.enqueue(new Uint8Array([0]));
							},
							pull(controller) {
								controller.close();
							},
							cancel() {
								cancelled++;
							},
						}),
						{ status, headers: { location: "/en" } },
					)
				: new Response(html, { headers: { "content-type": "text/html" } });
		};
		expect(await reader.readStaticSite("https://acme.com/")).toEqual({
			outcome: "read",
			html,
			finalUrl: "https://acme.com/en",
			bytes: Buffer.byteLength(html),
		});
		expect(lookups).toEqual(Array(4).fill("acme.com"));
		expect(calls.map((call) => call.url.pathname)).toEqual(["/", "/en"]);
		expect(cancelled).toBe(1);
	},
);

it("stops after three redirect hops and cancels the fourth response", async () => {
	const cancelled = respond(302, "/loop");
	expect(await reader.readStaticSite("https://acme.com/")).toEqual(
		refused("redirect_limit"),
	);
	expect(lookups).toEqual(Array(8).fill("acme.com"));
	expect(calls).toHaveLength(4);
	expect(cancelled()).toBe(4);
});

it.each([300, 304, 305, 306])(
	"refuses unsupported redirect status %s",
	async (status) => {
		const cancelled = respond(status, "/en");
		expect(await reader.readStaticSite("https://acme.com/")).toEqual(
			refused("redirect_refused"),
		);
		expect(calls).toHaveLength(1);
		expect(cancelled()).toBe(1);
	},
);

it("refuses redirects without Location", async () => {
	const cancelled = respond(302);
	expect(await reader.readStaticSite("https://acme.com/")).toEqual(
		refused("redirect_refused"),
	);
	expect(calls).toHaveLength(1);
	expect(cancelled()).toBe(1);
});

it("rejects DNS rebinding on a same-origin redirect before second transport", async () => {
	const cancelled = respond(302, "/en");
	siteStaticTransport.lookup = async (host) => {
		lookups.push(host);
		return [
			{
				address: lookups.length <= 2 ? "93.184.216.34" : "127.0.0.1",
				family: 4,
			},
		];
	};
	expect(await reader.readStaticSite("https://acme.com/")).toEqual(
		refused("address_not_public"),
	);
	expect(lookups).toEqual(Array(3).fill("acme.com"));
	expect(calls).toHaveLength(1);
	expect(cancelled()).toBe(1);
});

it.each([404, 410])(
	"skips missing document HTTP %s without reading its body",
	async (status) => {
		const cancelled = respond(status);
		expect(await reader.readStaticSite("https://acme.com/")).toEqual(
			refused("page_missing"),
		);
		expect(cancelled()).toBe(1);
		expect(calls).toHaveLength(1);
	},
);

it.each([429, 500, 502, 503, 599])(
	"reports HTTP %s as retryable failure without immediate retry",
	async (status) => {
		const cancelled = respond(status);
		expect(await reader.readStaticSite("https://acme.com/")).toEqual(
			refused("http_unavailable", true),
		);
		expect(cancelled()).toBe(1);
		expect(calls).toHaveLength(1);
	},
);

it.each([201, 202, 204, 206, 400, 401, 403, 418])(
	"rejects non-200 document HTTP %s",
	async (status) => {
		const cancelled = respond(status);
		expect(await reader.readStaticSite("https://acme.com/")).toEqual(
			refused("http_refused"),
		);
		expect(cancelled()).toBe(1);
		expect(calls).toHaveLength(1);
	},
);

it.each([
	"CERT_HAS_EXPIRED",
	"DEPTH_ZERO_SELF_SIGNED_CERT",
	"ERR_TLS_CERT_ALTNAME_INVALID",
])("treats %s as final without HTTP or alternate-IP fallback", async (code) => {
	siteStaticTransport.lookup = async (host) => {
		lookups.push(host);
		return [
			{ address: "93.184.216.34", family: 4 },
			{ address: "1.1.1.1", family: 4 },
		];
	};
	siteStaticTransport.fetch = async (url, init) => {
		calls.push({ url, init });
		throw Object.assign(new Error("secret page and credentials"), { code });
	};
	expect(await reader.readStaticSite("https://acme.com/")).toEqual(
		refused("certificate_invalid"),
	);
	expect(calls.map((call) => call.url.protocol)).toEqual(["https:"]);
});

it("redacts transport failures", async () => {
	siteStaticTransport.fetch = async (url, init) => {
		calls.push({ url, init });
		throw Object.assign(new Error("secret page and credentials"), {
			code: "ECONNRESET",
		});
	};
	expect(await reader.readStaticSite("https://acme.com/")).toEqual(
		refused("transport_failed", true),
	);
	expect(calls).toHaveLength(1);
});

it.each([
	null,
	"application/json",
	"application/xhtml+xml",
	"text/plain",
	"text/html; charset=iso-8859-1",
	"text/html; charset=utf-16",
	"text/html; charset=utf-8; charset=latin1",
])(
	"refuses unsupported document media %s before consuming bytes",
	async (contentType) => {
		let cancelled = 0;
		siteStaticTransport.fetch = async (url, init) => {
			calls.push({ url, init });
			const headers = new Headers();
			if (contentType) headers.set("content-type", contentType);
			return new Response(
				new ReadableStream({
					start(controller) {
						controller.enqueue(new TextEncoder().encode(html));
					},
					pull(controller) {
						controller.close();
					},
					cancel() {
						cancelled++;
					},
				}),
				{ headers },
			);
		};
		expect(await reader.readStaticSite("https://acme.com/")).toEqual(
			refused("media_refused"),
		);
		expect(cancelled).toBe(1);
	},
);

it.each(["text/html", 'TEXT/HTML; Charset="UTF-8"', "text/html; charset=utf8"])(
	"accepts UTF-8 HTML media %s",
	async (contentType) => {
		siteStaticTransport.fetch = async () =>
			new Response(html, { headers: { "content-type": contentType } });
		expect(await reader.readStaticSite("https://acme.com/")).toEqual({
			outcome: "read",
			html,
			finalUrl: "https://acme.com/",
			bytes: Buffer.byteLength(html),
		});
	},
);

function streamDocument(
	chunks: Uint8Array[],
	headers: Record<string, string> = {},
) {
	let pulls = 0;
	let cancelled = 0;
	siteStaticTransport.fetch = async (url, init) => {
		calls.push({ url, init });
		return new Response(
			new ReadableStream(
				{
					pull(controller) {
						const chunk = chunks[pulls++];
						if (chunk) controller.enqueue(chunk);
						else controller.close();
					},
					cancel() {
						cancelled++;
					},
				},
				{ highWaterMark: 0 },
			),
			{ headers: { "content-type": "text/html", ...headers } },
		);
	};
	return () => ({ pulls, cancelled });
}

it.each([
	"br",
	"gzip",
	"deflate",
	"compress",
	"zstd",
	"gzip, br",
	"identity, gzip",
	"identity, identity",
	"",
	"unknown",
])(
	"refuses Content-Encoding %s before any body read and cancels it",
	async (encoding) => {
		const state = streamDocument([new TextEncoder().encode(html)], {
			"content-encoding": encoding,
		});
		expect(await reader.readStaticSite("https://acme.com/")).toEqual(
			refused("content_encoding_refused"),
		);
		expect(state()).toEqual({ pulls: 0, cancelled: 1 });
	},
);

it.each([undefined, "identity", "IDENTITY", " identity "])(
	"accepts uncompressed Content-Encoding %s",
	async (encoding) => {
		streamDocument(
			[new TextEncoder().encode(html)],
			encoding === undefined ? {} : { "content-encoding": encoding },
		);
		expect(await reader.readStaticSite("https://acme.com/")).toEqual({
			outcome: "read",
			html,
			finalUrl: "https://acme.com/",
			bytes: Buffer.byteLength(html),
		});
	},
);

it.skipIf(process.env.S2C_REAL_RUNTIME !== "1").each(["br", "gzip"])(
	"refuses actual Node worker %s compressed response without returning body bytes",
	async (encoding) => {
		const plain = Buffer.alloc(16 * 1024 * 1024, 97);
		const compressed =
			encoding === "br" ? brotliCompressSync(plain) : gzipSync(plain);
		const { packet, telemetry, elapsed } = await workerFixture(
			compressed,
			encoding,
		);
		expect(packet).toEqual({
			version: 1,
			kind: "error",
			code: "CONTENT_ENCODING_REFUSED",
		});
		expect(packet.body).toBeUndefined();
		expect(telemetry.bodyReaders).toBe(0);
		expect(telemetry.destroyed).toBeGreaterThan(0);
		expect(telemetry.env).toEqual([]);
		expect(telemetry.requests).toBe(1);
		expect(elapsed).toBeLessThan(1000);
	},
);

it.skipIf(process.env.S2C_REAL_RUNTIME !== "1")(
	"enforces the byte cap on one raw server write through the actual Node worker",
	async () => {
		const { packet, telemetry } = await workerFixture(
			new Uint8Array(SITE_EXTRACTION.documentBytes * 4).fill(97),
		);
		expect(packet).toEqual({
			version: 1,
			kind: "error",
			code: "BODY_TOO_LARGE",
		});
		expect(packet.body).toBeUndefined();
		expect(telemetry.contentLength).toBeNull();
		expect(telemetry.requests).toBe(1);
		expect(telemetry.destroyed).toBeGreaterThan(0);
	},
);

it.skipIf(process.env.S2C_REAL_RUNTIME !== "1")(
	"enforces the total deadline before or during an actual Node response",
	async () => {
		const { packet, telemetry, elapsed } = await workerFixture("stall");
		expect(packet).toEqual({
			version: 1,
			kind: "error",
			code: "REQUEST_UNCERTAIN",
		});
		if (telemetry.bodyReaders > 0)
			expect(telemetry.destroyed).toBeGreaterThan(0);
		expect(elapsed).toBeLessThan(300);
		expect(telemetry.requests).toBe(1);
	},
);

it.each([302, 404])(
	"refuses encoded HTTP %s before redirect or status handling",
	async (status) => {
		const state = streamDocument([new TextEncoder().encode(html)], {
			"content-encoding": "gzip",
		});
		const transport = siteStaticTransport.fetch;
		siteStaticTransport.fetch = async (url, init) => {
			const response = await transport(url, init);
			Object.defineProperty(response, "status", { value: status });
			response.headers.set("location", "/en");
			return response;
		};
		expect(await reader.readStaticSite("https://acme.com/")).toEqual(
			refused("content_encoding_refused"),
		);
		expect(state()).toEqual({ pulls: 0, cancelled: 1 });
		expect(calls).toHaveLength(1);
	},
);

it("cancels one oversized raw chunk before decoding it", async () => {
	const state = streamDocument([
		new Uint8Array(SITE_EXTRACTION.documentBytes * 4).fill(0xff),
	]);
	expect(await reader.readStaticSite("https://acme.com/")).toEqual(
		refused("body_too_large"),
	);
	expect(state()).toEqual({ pulls: 1, cancelled: 1 });
});

it.each([null, "1", String(SITE_EXTRACTION.documentBytes + 1)])(
	"cancels oversized streaming HTML with Content-Length %s",
	async (length) => {
		const state = streamDocument(
			[
				new Uint8Array(SITE_EXTRACTION.documentBytes).fill(97),
				new Uint8Array([97]),
				new Uint8Array([97]),
			],
			length ? { "content-length": length } : {},
		);
		const result = await reader.readStaticSite("https://acme.com/");
		expect(result?.outcome).toBe("refused");
		expect(result).toEqual(refused("body_too_large"));
		expect(state()).toEqual({
			pulls: length === String(SITE_EXTRACTION.documentBytes + 1) ? 0 : 2,
			cancelled: 1,
		});
	},
);

it("accepts exactly two MiB of streamed document bytes", async () => {
	const body = "a".repeat(SITE_EXTRACTION.documentBytes);
	streamDocument([new TextEncoder().encode(body)]);
	const result = await reader.readStaticSite("https://acme.com/");
	expect(result?.outcome).toBe("read");
	expect(result).toEqual({
		outcome: "read",
		html: body,
		finalUrl: "https://acme.com/",
		bytes: SITE_EXTRACTION.documentBytes,
	});
});

it("rejects malformed UTF-8 while streaming and cancels unread bytes", async () => {
	const state = streamDocument([
		new Uint8Array([0xc3, 0x28]),
		new Uint8Array([97]),
	]);
	const result = await reader.readStaticSite("https://acme.com/");
	expect(result?.outcome).toBe("refused");
	expect(result).toEqual(refused("encoding_invalid"));
	expect(state()).toEqual({ pulls: 1, cancelled: 1 });
});

it("rejects truncated UTF-8 at the end of the stream", async () => {
	streamDocument([new Uint8Array([0xc3])]);
	const result = await reader.readStaticSite("https://acme.com/");
	expect(result?.outcome).toBe("refused");
	expect(result).toEqual(refused("encoding_invalid"));
});

it("decodes split UTF-8 and counts original BOM bytes", async () => {
	streamDocument([
		new Uint8Array([0xef, 0xbb]),
		new Uint8Array([0xbf, 0xc3]),
		new Uint8Array([0xa9]),
	]);
	expect(await reader.readStaticSite("https://acme.com/")).toEqual({
		outcome: "read",
		html: "é",
		bytes: 5,
		finalUrl: "https://acme.com/",
	});
});

it("retains a second UTF-8 BOM as document content", async () => {
	streamDocument([new Uint8Array([0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 97])]);
	expect(await reader.readStaticSite("https://acme.com/")).toEqual({
		outcome: "read",
		html: "\uFEFFa",
		bytes: 7,
		finalUrl: "https://acme.com/",
	});
});

it("enforces the total deadline during DNS and prevents late transport", async () => {
	siteStaticTransport.lookup = async (host) => {
		lookups.push(host);
		await Bun.sleep(80);
		return [{ address: "93.184.216.34", family: 4 }];
	};
	expect(
		await reader.readStaticSite("https://acme.com/", { timeoutMs: 15 }),
	).toEqual(refused("deadline_exceeded"));
	await Bun.sleep(100);
	expect(calls).toHaveLength(0);
});

it("aborts a delayed document request and cancels its late body", async () => {
	let cancelled = 0;
	siteStaticTransport.fetch = async (url, init) => {
		calls.push({ url, init });
		await Bun.sleep(80);
		let finish: ReturnType<typeof setTimeout> | undefined;
		return new Response(
			new ReadableStream({
				start(controller) {
					finish = setTimeout(() => controller.close(), 80);
				},
				cancel() {
					clearTimeout(finish);
					cancelled++;
				},
			}),
			{ headers: { "content-type": "text/html" } },
		);
	};
	const started = performance.now();
	const result = await reader.readStaticSite("https://acme.com/", {
		timeoutMs: 15,
	});
	expect(result).toEqual(refused("deadline_exceeded"));
	expect(performance.now() - started).toBeLessThan(70);
	expect(calls[0]?.init.signal?.aborted).toBe(true);
	await Bun.sleep(100);
	expect(cancelled).toBe(1);
});

it("cancels a stalled document body at the total deadline", async () => {
	let cancelled = 0;
	let finish: ReturnType<typeof setTimeout> | undefined;
	siteStaticTransport.fetch = async (url, init) => {
		calls.push({ url, init });
		return new Response(
			new ReadableStream({
				start(controller) {
					finish = setTimeout(() => controller.close(), 80);
				},
				cancel() {
					clearTimeout(finish);
					cancelled++;
				},
			}),
			{ headers: { "content-type": "text/html" } },
		);
	};
	expect(
		await reader.readStaticSite("https://acme.com/", { timeoutMs: 15 }),
	).toEqual(refused("deadline_exceeded"));
	expect(cancelled).toBe(1);
	expect(calls[0]?.init.signal?.aborted).toBe(true);
});

it("shares one total deadline across redirect hops", async () => {
	siteStaticTransport.fetch = async (url, init) => {
		calls.push({ url, init });
		await Bun.sleep(30);
		return new Response(html, {
			status: calls.length < 3 ? 302 : 200,
			headers: { location: "/en", "content-type": "text/html" },
		});
	};
	expect(
		await reader.readStaticSite("https://acme.com/", { timeoutMs: 45 }),
	).toEqual(refused("deadline_exceeded"));
	await Bun.sleep(90);
	expect(calls).toHaveLength(2);
});

it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
	"rejects invalid deadline %s before DNS",
	async (timeoutMs) => {
		expect(
			await reader.readStaticSite("https://acme.com/", { timeoutMs }),
		).toEqual(refused("deadline_invalid"));
		expect(lookups).toHaveLength(0);
		expect(calls).toHaveLength(0);
	},
);

it("refuses an already-cancelled read before DNS", async () => {
	const controller = new AbortController();
	controller.abort(new Error("secret cancellation reason"));
	expect(
		await reader.readStaticSite("https://acme.com/", {
			signal: controller.signal,
		}),
	).toEqual(refused("cancelled"));
	expect(lookups).toHaveLength(0);
	expect(calls).toHaveLength(0);
});

it("cancels during DNS without late transport", async () => {
	const controller = new AbortController();
	siteStaticTransport.lookup = async (host) => {
		lookups.push(host);
		setTimeout(() => controller.abort(new Error("secret")), 5);
		await Bun.sleep(60);
		return [{ address: "93.184.216.34", family: 4 }];
	};
	expect(
		await reader.readStaticSite("https://acme.com/", {
			signal: controller.signal,
		}),
	).toEqual(refused("cancelled"));
	await Bun.sleep(80);
	expect(calls).toHaveLength(0);
});

it("cancels during transport and cancels the late response", async () => {
	const controller = new AbortController();
	let cancelled = 0;
	siteStaticTransport.fetch = async (url, init) => {
		calls.push({ url, init });
		controller.abort(new Error("secret"));
		await Bun.sleep(20);
		return new Response(
			new ReadableStream({
				start(stream) {
					stream.enqueue(new Uint8Array([97]));
				},
				pull(stream) {
					stream.close();
				},
				cancel() {
					cancelled++;
				},
			}),
			{ headers: { "content-type": "text/html" } },
		);
	};
	expect(
		await reader.readStaticSite("https://acme.com/", {
			signal: controller.signal,
		}),
	).toEqual(refused("cancelled"));
	await Bun.sleep(40);
	expect(cancelled).toBe(1);
	expect(calls).toHaveLength(1);
});

it("cancels during body streaming and releases the reader lock", async () => {
	const controller = new AbortController();
	let cancelled = 0;
	let body: ReadableStream<Uint8Array> | undefined;
	siteStaticTransport.fetch = async () => {
		let finish: ReturnType<typeof setTimeout> | undefined;
		body = new ReadableStream({
			start(stream) {
				setTimeout(() => controller.abort(new Error("secret")), 5);
				finish = setTimeout(() => stream.close(), 60);
			},
			cancel() {
				clearTimeout(finish);
				cancelled++;
			},
		});
		return new Response(body, { headers: { "content-type": "text/html" } });
	};
	expect(
		await reader.readStaticSite("https://acme.com/", {
			signal: controller.signal,
		}),
	).toEqual(refused("cancelled"));
	await Bun.sleep(0);
	expect(cancelled).toBe(1);
	expect(body?.locked).toBe(false);
});

it("does not classify HTTP 600 as a retryable 5xx response", async () => {
	let cancelled = 0;
	siteStaticTransport.fetch = async () => {
		const response = new Response(
			new ReadableStream({
				cancel() {
					cancelled++;
				},
			}),
		);
		Object.defineProperty(response, "status", { value: 600 });
		return response;
	};
	expect(await reader.readStaticSite("https://acme.com/")).toEqual(
		refused("http_refused"),
	);
	expect(cancelled).toBe(1);
});

it("settles synchronous DNS cancellation without waiting for lookup completion", async () => {
	const controller = new AbortController();
	siteStaticTransport.lookup = async () => {
		controller.abort();
		await Bun.sleep(80);
		return [{ address: "93.184.216.34", family: 4 }];
	};
	const started = performance.now();
	const result = await reader.readStaticSite("https://acme.com/", {
		signal: controller.signal,
	});
	expect(performance.now() - started).toBeLessThan(60);
	expect(result).toEqual(refused("cancelled"));
	await Bun.sleep(100);
	expect(calls).toHaveLength(0);
});

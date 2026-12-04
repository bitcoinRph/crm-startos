import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
	type PinnedFetchInit,
	safeFetch,
	safeFetchTransport,
} from "../src/safe-fetch";

type Lookup = typeof safeFetchTransport.lookup;
type Answer = Awaited<ReturnType<Lookup>>;
type Call = { url: URL; init: PinnedFetchInit };

const original = { ...safeFetchTransport };

function answers(...byLookup: Record<string, Answer>[]) {
	const seen: string[] = [];
	safeFetchTransport.lookup = async (hostname) => {
		seen.push(hostname);
		const table = byLookup[Math.min(seen.length, byLookup.length) - 1];
		const answer = table?.[hostname];
		if (!answer) throw new Error(`${hostname} did not resolve`);
		return answer;
	};
	return seen;
}

function transport(respond: (call: Call) => Response | Error) {
	const calls: Call[] = [];
	safeFetchTransport.fetch = async (url, init) => {
		const call = { url, init };
		calls.push(call);
		const result = respond(call);
		if (result instanceof Error) throw result;
		return result;
	};
	return calls;
}

function headerOf(call: Call | undefined, name: string) {
	return new Headers(call?.init.headers).get(name);
}

beforeEach(() => {
	safeFetchTransport.lookup = original.lookup;
	safeFetchTransport.fetch = original.fetch;
});

afterEach(() => {
	safeFetchTransport.lookup = original.lookup;
	safeFetchTransport.fetch = original.fetch;
});

describe("safeFetch address pinning", () => {
	it("connects to the address that passed the check, not a second lookup", async () => {
		const seen = answers(
			{ "rebind.test": [{ address: "93.184.216.34", family: 4 }] },
			{ "rebind.test": [{ address: "10.0.0.5", family: 4 }] },
		);
		const calls = transport(() => new Response("ok"));

		const result = await safeFetch("http://rebind.test/logo.png");

		expect(result?.response.status).toBe(200);
		expect(calls).toHaveLength(1);
		expect(calls[0]?.url.hostname).toBe("93.184.216.34");
		expect(calls[0]?.url.pathname).toBe("/logo.png");
		expect(headerOf(calls[0], "host")).toBe("rebind.test");
		expect(seen).toEqual(["rebind.test"]);
	});

	it("keeps the original host and port in Host and the TLS server name", async () => {
		answers({ "example.test": [{ address: "93.184.216.34", family: 4 }] });
		const calls = transport(() => new Response("ok"));

		const result = await safeFetch("https://example.test:8443/a?b=1");

		expect(result?.url.href).toBe("https://example.test:8443/a?b=1");
		expect(calls[0]?.url.href).toBe("https://93.184.216.34:8443/a?b=1");
		expect(headerOf(calls[0], "host")).toBe("example.test:8443");
		expect(calls[0]?.init.tls?.serverName).toBe("example.test");
	});

	it("brackets an IPv6 address in the pinned URL", async () => {
		answers({
			"v6.test": [{ address: "2606:4700:4700::1111", family: 6 }],
		});
		const calls = transport(() => new Response("ok"));

		await safeFetch("https://v6.test/");

		expect(calls[0]?.url.hostname).toBe("[2606:4700:4700::1111]");
		expect(headerOf(calls[0], "host")).toBe("v6.test");
		expect(calls[0]?.init.tls?.serverName).toBe("v6.test");
	});

	it("tries the next checked address when a connection fails", async () => {
		answers({
			"two.test": [
				{ address: "2606:4700:4700::1111", family: 6 },
				{ address: "93.184.216.34", family: 4 },
			],
		});
		const calls = transport((call) =>
			call.url.hostname.startsWith("[")
				? new Error("unreachable")
				: new Response("ok"),
		);

		const result = await safeFetch("http://two.test/");

		expect(result?.response.status).toBe(200);
		expect(calls.map((call) => call.url.hostname)).toEqual([
			"[2606:4700:4700::1111]",
			"93.184.216.34",
		]);
	});

	it("retries a second vetted address under throwOnError after transport failure", async () => {
		const seen = answers({
			"two.test": [
				{ address: "2606:4700:4700::1111", family: 6 },
				{ address: "93.184.216.34", family: 4 },
			],
		});
		const calls = transport((call) =>
			call.url.hostname.startsWith("[")
				? Object.assign(new Error("unreachable"), { code: "ENETUNREACH" })
				: new Response("ok"),
		);
		const result = await safeFetch("https://two.test/", { throwOnError: true });
		expect(result?.response.status).toBe(200);
		expect(calls.map((call) => call.url.hostname)).toEqual([
			"[2606:4700:4700::1111]",
			"93.184.216.34",
		]);
		expect(
			calls.every((call) => call.init.tls?.serverName === "two.test"),
		).toBe(true);
		expect(seen).toEqual(["two.test"]);
	});

	const legacyFailures = [
		{
			name: "certificate Error",
			failure: Object.assign(new Error("expired certificate"), {
				code: "CERT_HAS_EXPIRED",
			}),
		},
		{
			name: "unknown coded Error",
			failure: Object.assign(new Error("unknown failure"), {
				code: "UNKNOWN_TRANSPORT_FAILURE",
			}),
		},
		{ name: "string", failure: "connection failed" },
		{ name: "plain object", failure: { code: "UNKNOWN_TRANSPORT_FAILURE" } },
		{ name: "null", failure: null },
		{ name: "undefined", failure: undefined },
	].flatMap(({ name, failure }) => [
		{ name: `${name}, default options`, failure, options: undefined },
		{
			name: `${name}, throwOnError=false`,
			failure,
			options: { throwOnError: false },
		},
	]);

	it.each(legacyFailures)(
		"preserves alternate-address fallback after $name",
		async ({ failure, options }) => {
			const seen = answers({
				"two.test": [
					{ address: "93.184.216.34", family: 4 },
					{ address: "8.8.8.8", family: 4 },
					{ address: "1.1.1.1", family: 4 },
				],
			});
			const calls = transport((call) => {
				if (call.url.hostname !== "1.1.1.1") throw failure;
				return new Response("ok");
			});
			const result = await safeFetch("https://two.test/", options);
			expect(result?.response.status).toBe(200);
			expect(calls.map((call) => call.url.hostname)).toEqual([
				"93.184.216.34",
				"8.8.8.8",
				"1.1.1.1",
			]);
			expect(calls.every((call) => headerOf(call, "host") === "two.test")).toBe(
				true,
			);
			expect(
				calls.every((call) => call.init.tls?.serverName === "two.test"),
			).toBe(true);
			expect(seen).toEqual(["two.test"]);
		},
	);

	it.each(legacyFailures)(
		"returns null only after exhausting addresses after $name",
		async ({ failure, options }) => {
			answers({
				"two.test": [
					{ address: "93.184.216.34", family: 4 },
					{ address: "8.8.8.8", family: 4 },
				],
			});
			const calls = transport(() => {
				throw failure;
			});
			expect(await safeFetch("https://two.test/", options)).toBeNull();
			expect(calls).toHaveLength(2);
		},
	);

	it("does not retry certificate failures with throwOnError=true", async () => {
		answers({
			"two.test": [
				{ address: "93.184.216.34", family: 4 },
				{ address: "8.8.8.8", family: 4 },
			],
		});
		const failure = Object.assign(new Error("expired certificate"), {
			code: "CERT_HAS_EXPIRED",
		});
		const calls = transport((call) =>
			call.url.hostname === "93.184.216.34" ? failure : new Response("ok"),
		);
		await expect(
			safeFetch("https://two.test/", { throwOnError: true }),
		).rejects.toBe(failure);
		expect(calls).toHaveLength(1);
	});

	it.each([
		{ name: "uncoded Error", failure: new Error("unknown failure") },
		{ name: "string", failure: "connection failed" },
		{ name: "plain object", failure: { code: "ECONNRESET" } },
		{ name: "null", failure: null },
		{ name: "undefined", failure: undefined },
	])("does not retry $name with throwOnError=true", async ({ failure }) => {
		answers({
			"two.test": [
				{ address: "93.184.216.34", family: 4 },
				{ address: "8.8.8.8", family: 4 },
			],
		});
		const calls = transport((call) => {
			if (call.url.hostname === "93.184.216.34") throw failure;
			return new Response("ok");
		});
		await expect(
			safeFetch("https://two.test/", { throwOnError: true }),
		).rejects.toBe(failure);
		expect(calls).toHaveLength(1);
	});

	it("never retries an unrecognized typed transport failure", async () => {
		answers({
			"two.test": [
				{ address: "93.184.216.34", family: 4 },
				{ address: "8.8.8.8", family: 4 },
			],
		});
		const failure = Object.assign(new Error("unclassified TLS failure"), {
			code: "UNABLE_TO_DECRYPT_CERT_SIGNATURE",
		});
		const calls = transport((call) =>
			call.url.hostname === "93.184.216.34" ? failure : new Response("ok"),
		);
		await expect(
			safeFetch("https://two.test/", { throwOnError: true }),
		).rejects.toBe(failure);
		expect(calls).toHaveLength(1);
	});

	it("pins every redirect hop to the address it checked", async () => {
		answers({
			"first.test": [{ address: "93.184.216.34", family: 4 }],
			"second.test": [{ address: "8.8.8.8", family: 4 }],
		});
		const calls = transport((call) =>
			call.url.hostname === "93.184.216.34"
				? new Response(null, {
						status: 302,
						headers: { location: "http://second.test/next" },
					})
				: new Response("done"),
		);

		const result = await safeFetch("http://first.test/start");

		expect(result?.url.href).toBe("http://second.test/next");
		expect(calls.map((call) => call.url.hostname)).toEqual([
			"93.184.216.34",
			"8.8.8.8",
		]);
		expect(headerOf(calls[1], "host")).toBe("second.test");
	});

	it("does not follow a redirect to a private host", async () => {
		answers({
			"first.test": [{ address: "93.184.216.34", family: 4 }],
			"inner.test": [{ address: "10.0.0.5", family: 4 }],
		});
		const calls = transport(
			() =>
				new Response(null, {
					status: 302,
					headers: { location: "http://inner.test/" },
				}),
		);

		expect(await safeFetch("http://first.test/")).toBeNull();
		expect(calls).toHaveLength(1);
	});

	it("does not rewrite an IP literal", async () => {
		const seen = answers({});
		const calls = transport(() => new Response("ok"));

		await safeFetch("https://1.1.1.1/x");

		expect(seen).toEqual([]);
		expect(calls[0]?.url.href).toBe("https://1.1.1.1/x");
		expect(calls[0]?.init.tls).toBeUndefined();
		expect(headerOf(calls[0], "host")).toBeNull();
	});
});

describe("safeFetch opt-in target policy", () => {
	it("never sends after caller cancellation during DNS", async () => {
		const controller = new AbortController();
		safeFetchTransport.lookup = async () => {
			controller.abort();
			return [{ address: "93.184.216.34", family: 4 }];
		};
		const calls = transport(() => new Response("ok"));
		expect(
			await safeFetch("https://company.test/", { signal: controller.signal }),
		).toBeNull();
		expect(calls).toHaveLength(0);
	});
	it.each(["target", "address"])(
		"does not retry a rejected %s policy under throwOnError",
		async (policy) => {
			const seen = answers({
				"company.test": [
					{ address: "93.184.216.34", family: 4 },
					{ address: "8.8.8.8", family: 4 },
				],
			});
			const calls = transport(() => new Response("ok"));
			expect(
				await safeFetch("https://company.test/", {
					throwOnError: true,
					targetPolicy: policy === "target" ? () => false : undefined,
					addressPolicy: policy === "address" ? () => false : undefined,
				}),
			).toBeNull();
			expect(calls).toHaveLength(0);
			expect(seen).toHaveLength(policy === "target" ? 0 : 1);
		},
	);

	it.each(["target", "address"])(
		"does not retry a thrown %s policy under throwOnError",
		async (policy) => {
			answers({ "company.test": [{ address: "93.184.216.34", family: 4 }] });
			const calls = transport(() => new Response("ok"));
			const failure = Object.assign(new Error("policy failure"), {
				code: "ECONNRESET",
			});
			const reject = () => {
				throw failure;
			};
			await expect(
				safeFetch("https://company.test/", {
					throwOnError: true,
					targetPolicy: policy === "target" ? reject : undefined,
					addressPolicy: policy === "address" ? reject : undefined,
				}),
			).rejects.toBe(failure);
			expect(calls).toHaveLength(0);
		},
	);

	it("throws the last transport failure after exhausting vetted addresses", async () => {
		answers({
			"company.test": [
				{ address: "93.184.216.34", family: 4 },
				{ address: "8.8.8.8", family: 4 },
			],
		});
		const first = Object.assign(new Error("first address failed"), {
			code: "ECONNREFUSED",
		});
		const last = Object.assign(new Error("second address failed"), {
			code: "ECONNRESET",
		});
		const calls = transport((call) =>
			call.url.hostname === "93.184.216.34" ? first : last,
		);
		await expect(
			safeFetch("https://company.test/", { throwOnError: true }),
		).rejects.toBe(last);
		expect(calls).toHaveLength(2);
	});

	it("returns a manual redirect without contacting its destination", async () => {
		const seen = answers({
			"company.test": [{ address: "93.184.216.34", family: 4 }],
		});
		const calls = transport(
			() =>
				new Response(null, {
					status: 302,
					headers: { location: "https://other.test/" },
				}),
		);
		expect(
			(await safeFetch("https://company.test/", { redirect: "manual" }))
				?.response.status,
		).toBe(302);
		expect(calls).toHaveLength(1);
		expect(seen).toEqual(["company.test"]);
	});

	it("applies the additional address policy to every DNS answer", async () => {
		answers({
			"company.test": [
				{ address: "93.184.216.34", family: 4 },
				{ address: "192.0.2.1", family: 4 },
			],
		});
		const calls = transport(() => new Response("ok"));
		expect(
			await safeFetch("https://company.test/", {
				addressPolicy: (address) => address !== "192.0.2.1",
			}),
		).toBeNull();
		expect(calls).toHaveLength(0);
	});

	it("preserves transport errors only for callers that request them", async () => {
		answers({ "company.test": [{ address: "93.184.216.34", family: 4 }] });
		const failure = new Error("certificate failed");
		transport(() => failure);
		await expect(
			safeFetch("https://company.test/", { throwOnError: true }),
		).rejects.toBe(failure);
		expect(await safeFetch("https://company.test/")).toBeNull();
	});
	it("checks each redirect target before DNS or transport", async () => {
		const seen = answers({
			"company.test": [{ address: "93.184.216.34", family: 4 }],
			"weibo.com": [{ address: "8.8.8.8", family: 4 }],
		});
		const calls = transport(
			() =>
				new Response(null, {
					status: 302,
					headers: { location: "https://weibo.com/" },
				}),
		);

		expect(
			await safeFetch("https://company.test/", {
				targetPolicy: (url) => url.hostname === "company.test",
			}),
		).toBeNull();
		expect(calls).toHaveLength(1);
		expect(seen).toEqual(["company.test"]);
	});
});

describe("safeFetch dangerous transition and reserved addresses", () => {
	it.each([
		"64:ff9b::a00:1",
		"64:ff9b::7f00:1",
		"2002:0a00:0001::1",
		"2002:7f00:0001::1",
		"2001:0:4136:e378:8000:63bf:3fff:fdd2",
		"192.0.0.1",
		"192.0.0.170",
		"::ffff:192.0.0.1",
		"::ffff:c000:aa",
	])(
		"refuses dangerous literal and DNS answer %s before transport",
		async (address) => {
			const seen = answers({
				"mixed.test": [
					{ address: "93.184.216.34", family: 4 },
					{ address, family: address.includes(":") ? 6 : 4 },
				],
			});
			const calls = transport(() => new Response("ok"));
			const literal = address.includes(":") ? `[${address}]` : address;
			expect(
				await safeFetch(`https://${literal}/`, { throwOnError: true }),
			).toBeNull();
			expect(
				await safeFetch("https://mixed.test/", { throwOnError: true }),
			).toBeNull();
			expect(calls).toHaveLength(0);
			expect(seen).toEqual(["mixed.test"]);
		},
	);

	it.each([
		"::ffff:8.8.8.8",
		"::ffff:808:808",
		"::ffff:93.184.216.34",
		"192.0.0.9",
		"192.0.0.10",
		"::ffff:192.0.0.9",
		"::ffff:192.0.0.10",
		"192.0.1.1",
		"64:ff9b:0:1::1",
		"2001:1::1",
		"2003::1",
	])("preserves existing public address behavior: %s", async (address) => {
		answers({
			"public.test": [{ address, family: address.includes(":") ? 6 : 4 }],
		});
		const calls = transport(() => new Response("ok"));
		expect((await safeFetch("https://public.test/"))?.response.status).toBe(
			200,
		);
		const literal = address.includes(":") ? `[${address}]` : address;
		expect((await safeFetch(`https://${literal}/`))?.response.status).toBe(200);
		expect(calls).toHaveLength(2);
	});
});

describe("safeFetch refusals", () => {
	it("refuses a host that resolves to a private address", async () => {
		answers({ "inner.test": [{ address: "192.168.1.10", family: 4 }] });
		const calls = transport(() => new Response("ok"));

		expect(await safeFetch("http://inner.test/")).toBeNull();
		expect(calls).toHaveLength(0);
	});

	it("refuses a host when any answer is private", async () => {
		answers({
			"mixed.test": [
				{ address: "93.184.216.34", family: 4 },
				{ address: "169.254.169.254", family: 4 },
			],
		});
		const calls = transport(() => new Response("ok"));

		expect(await safeFetch("http://mixed.test/")).toBeNull();
		expect(calls).toHaveLength(0);
	});

	it("refuses private IP literals including [::1]", async () => {
		const calls = transport(() => new Response("ok"));

		for (const url of [
			"http://127.0.0.1/",
			"http://[::1]/",
			"http://10.0.0.1:8080/",
			"http://[::ffff:7f00:1]/",
			"http://169.254.169.254/latest",
		])
			expect(await safeFetch(url)).toBeNull();
		expect(calls).toHaveLength(0);
	});

	it("refuses a host that does not resolve and non-http schemes", async () => {
		answers({});
		const calls = transport(() => new Response("ok"));

		expect(await safeFetch("http://nowhere.test/")).toBeNull();
		expect(await safeFetch("file:///etc/passwd")).toBeNull();
		expect(await safeFetch("not a url")).toBeNull();
		expect(calls).toHaveLength(0);
	});
});

import { afterEach, expect, it } from "bun:test";
import { fakeStaticBudget } from "./site-static-budget-fixture";
import { readDocumentFixture as readStaticSite } from "./site-static-document-fixture";

fakeStaticBudget();

import {
	fetchStaticDocument,
	siteStaticTransport,
} from "../agent/lib/site-static-transport";

const original = { ...siteStaticTransport };
afterEach(() => Object.assign(siteStaticTransport, original));
const publicAddresses = ["93.184.216.34", "1.1.1.1", "8.8.8.8", "9.9.9.9"];

it("caps pre-connect retries at three distinct vetted addresses per hop despite duplicates", async () => {
	siteStaticTransport.lookup = async () =>
		publicAddresses.flatMap((address) => [
			{ address, family: 4 },
			{ address, family: 4 },
		]);
	const attempts: string[] = [];
	siteStaticTransport.fetch = async (url) => {
		attempts.push(url.hostname);
		throw Object.assign(new Error("synthetic pre-connect refusal"), {
			code: "ECONNREFUSED",
		});
	};
	await readStaticSite("https://s2e-fixture.example.com/");
	expect(attempts).toEqual(["93.184.216.34", "1.1.1.1", "8.8.8.8"]);
});

it("does not advertise unknown transport failures for future scheduler retry", async () => {
	let attempts = 0;
	siteStaticTransport.lookup = async () =>
		publicAddresses.map((address) => ({ address, family: 4 }));
	siteStaticTransport.fetch = async () => {
		attempts++;
		throw Object.assign(new Error("synthetic unknown stage"), {
			code: "UNRECOGNIZED_ERROR",
		});
	};
	expect(await readStaticSite("https://s2e-fixture.example.com/")).toEqual({
		outcome: "refused",
		reason: "transport_failed",
		status: "SKIPPED",
		retryable: false,
	});
	expect(attempts).toBe(1);
});

it("does not advertise deadline uncertainty after transport starts for scheduler retry", async () => {
	let attempts = 0;
	siteStaticTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
	];
	siteStaticTransport.fetch = async () => {
		attempts++;
		await Bun.sleep(50);
		throw new Error("synthetic stalled transport");
	};
	expect(
		await readStaticSite("https://s2e-fixture.example.com/", { timeoutMs: 10 }),
	).toEqual({
		outcome: "refused",
		reason: "deadline_exceeded",
		status: "SKIPPED",
		retryable: false,
	});
	await Bun.sleep(60);
	expect(attempts).toBe(1);
});

it.each(["empty", "error"])(
	"retains retryable DNS %s failure with zero transport",
	async (mode) => {
		let attempts = 0;
		siteStaticTransport.lookup = async () => {
			if (mode === "error") throw new Error("synthetic resolver failure");
			return [];
		};
		siteStaticTransport.fetch = async () => {
			attempts++;
			throw new Error("unexpected transport");
		};
		expect(await readStaticSite("https://s2e-fixture.example.com/")).toEqual({
			outcome: "refused",
			reason: "robots_unreachable",
			status: "FAILED",
			retryable: true,
		});
		expect(attempts).toBe(0);
	},
);

it.each(["127.0.0.1", "::1", "invalid", "family-mismatch"])(
	"validates unsafe DNS %s beyond the attempt cap before any transport",
	async (unsafe) => {
		siteStaticTransport.lookup = async () => [
			...publicAddresses.map((address) => ({ address, family: 4 })),
			{
				address: unsafe === "family-mismatch" ? "1.0.0.1" : unsafe,
				family: unsafe.includes(":") || unsafe === "family-mismatch" ? 6 : 4,
			},
		];
		let attempts = 0;
		siteStaticTransport.fetch = async () => {
			attempts++;
			throw new Error("unexpected transport");
		};
		expect(await readStaticSite("https://s2e-fixture.example.com/")).toEqual({
			outcome: "refused",
			reason: "address_not_public",
			status: "SKIPPED",
			retryable: false,
		});
		expect(attempts).toBe(0);
	},
);

it("deduplicates equivalent IPv6 spellings before counting attempts", async () => {
	siteStaticTransport.lookup = async () => [
		{ address: "2606:4700:4700::1111", family: 6 },
		{ address: "2606:4700:4700:0:0:0:0:1111", family: 6 },
		{ address: "2606:4700:4700::1001", family: 6 },
	];
	const attempts: string[] = [];
	siteStaticTransport.fetch = async (url) => {
		attempts.push(url.hostname);
		throw Object.assign(new Error("synthetic pre-connect refusal"), {
			code: "ECONNREFUSED",
		});
	};
	await readStaticSite("https://s2e-fixture.example.com/");
	expect(attempts).toEqual([
		"[2606:4700:4700::1111]",
		"[2606:4700:4700::1001]",
	]);
});

it.each([
	"ECONNREFUSED",
	"ECONNRESET",
	"EPIPE",
	"ETIMEDOUT",
	"EHOSTUNREACH",
	"ENETUNREACH",
	"ECONNABORTED",
])(
	"preserves the last exhausted pre-connect %s error after three distinct attempts",
	async (code) => {
		siteStaticTransport.lookup = async () =>
			publicAddresses.map((address) => ({ address, family: 4 }));
		const errors: Error[] = [];
		siteStaticTransport.fetch = async () => {
			const error = Object.assign(new Error("synthetic pre-connect failure"), {
				code,
			});
			errors.push(error);
			throw error;
		};
		let caught: unknown;
		try {
			await fetchStaticDocument(
				new URL("https://s2e-fixture.example.com/"),
				new AbortController().signal,
				1000,
			);
		} catch (error) {
			caught = error;
		}
		expect(errors).toHaveLength(3);
		expect(caught).toBe(errors[2]);
	},
);

it.each([
	"REQUEST_UNCERTAIN",
	"PIN_REFUSED",
	"TRANSPORT_FAILED",
	"CERT_HAS_EXPIRED",
	"ERR_TLS_CERT_ALTNAME_INVALID",
	"UNKNOWN_CODE",
	"RESOLUTION_FAILED",
])("never tries an alternate address for %s", async (code) => {
	siteStaticTransport.lookup = async () =>
		publicAddresses.map((address) => ({ address, family: 4 }));
	let attempts = 0;
	siteStaticTransport.fetch = async () => {
		attempts++;
		throw Object.assign(new Error("synthetic refusal"), { code });
	};
	await readStaticSite("https://s2e-fixture.example.com/");
	expect(attempts).toBe(1);
});

it("starts a fresh three-distinct-address budget after each admitted redirect", async () => {
	siteStaticTransport.lookup = async () =>
		publicAddresses.map((address) => ({ address, family: 4 }));
	const attempts: string[] = [];
	siteStaticTransport.fetch = async (url) => {
		attempts.push(url.href);
		if (url.hostname !== "8.8.8.8")
			throw Object.assign(new Error("synthetic pre-connect refusal"), {
				code: "ECONNREFUSED",
			});
		return url.pathname === "/"
			? new Response(null, { status: 302, headers: { location: "/en" } })
			: new Response("body", { headers: { "content-type": "text/html" } });
	};
	expect(
		(await readStaticSite("https://s2e-fixture.example.com/")).outcome,
	).toBe("read");
	expect(attempts).toEqual([
		"https://93.184.216.34/",
		"https://1.1.1.1/",
		"https://8.8.8.8/",
		"https://93.184.216.34/en",
		"https://1.1.1.1/en",
		"https://8.8.8.8/en",
	]);
});

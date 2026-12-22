import { afterEach, expect, it, spyOn } from "bun:test";
import childProcess from "node:child_process";
import {
	fetchStaticDocument,
	siteStaticTransport,
} from "../agent/lib/site-static-transport";
import { fakeStaticBudget } from "./site-static-budget-fixture";
import { framedSpawn } from "./site-static-child-fixture";
import { readDocumentFixture as readStaticSite } from "./site-static-document-fixture";

fakeStaticBudget();

const lookup = siteStaticTransport.lookup;
afterEach(() => {
	siteStaticTransport.lookup = lookup;
});
const response = {
	version: 1,
	kind: "response",
	status: 200,
	headers: {
		contentType: "text/html",
		contentEncoding: null,
		contentLength: null,
		location: null,
	},
	body: "YQ==",
};
type TestPacket = {
	version: number;
	kind: string;
	status: number;
	headers: {
		contentType: string | null;
		contentEncoding: string | null;
		contentLength: string | null;
		location: string | null;
		cookie?: string;
	};
	body: string | number;
	injected?: boolean;
};
function frame(value: TestPacket) {
	return frameText(JSON.stringify(value));
}
function frameText(text: string) {
	const body = Buffer.from(text);
	return Buffer.concat([
		Buffer.from(body.length.toString(16).padStart(8, "0")),
		body,
	]);
}

it.each([
	["bad prefix", Buffer.from("zzzzzzzz")],
	[
		"high-bit prefix",
		Buffer.concat([
			frame(response)
				.subarray(0, 8)
				.map((byte) => byte | 0x80),
			frame(response).subarray(8),
		]),
	],
	[
		"duplicate JSON keys",
		frameText(
			JSON.stringify(response).replace(
				'"version":1',
				'"version":2,"version":1',
			),
		),
	],
	["BOM-prefixed JSON", frameText(`\uFEFF${JSON.stringify(response)}`)],
	["oversize declaration", Buffer.from("ffffffff")],
	["truncated frame", frame(response).subarray(0, -1)],
	["trailing bytes", Buffer.concat([frame(response), Buffer.from("x")])],
	["extra keys", frame({ ...response, injected: true })],
	["wrong version", frame({ ...response, version: 2 })],
	["noncanonical base64", frame({ ...response, body: "YQ" })],
	["wrong body type", frame({ ...response, body: 1 })],
	[
		"extra header keys",
		frame({
			...response,
			headers: { ...response.headers, cookie: "secret" },
		}),
	],
	["malformed JSON", Buffer.from("00000001{")],
])("refuses worker %s and reaps it", async (_label, bytes) => {
	siteStaticTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
	];
	let kills = 0;
	const spawn = spyOn(childProcess, "spawn").mockImplementation(
		framedSpawn(bytes, () => {
			kills++;
		}),
	);
	try {
		expect(await readStaticSite("https://acme.com/")).toEqual({
			outcome: "refused",
			reason: "transport_failed",
			status: "SKIPPED",
			retryable: false,
		});
		expect(kills).toBeGreaterThan(0);
	} finally {
		spawn.mockRestore();
	}
});

it("blocks a direct static transport target before DNS", async () => {
	let lookups = 0;
	siteStaticTransport.lookup = async () => {
		lookups++;
		return [{ address: "93.184.216.34", family: 4 }];
	};
	const spawn = spyOn(childProcess, "spawn").mockImplementation(
		framedSpawn(frame(response)),
	);
	try {
		expect(
			await fetchStaticDocument(
				new URL("https://weibo.com/"),
				new AbortController().signal,
				100,
			),
		).toBeNull();
		expect(lookups).toBe(0);
		expect(spawn).not.toHaveBeenCalled();
	} finally {
		spawn.mockRestore();
	}
});

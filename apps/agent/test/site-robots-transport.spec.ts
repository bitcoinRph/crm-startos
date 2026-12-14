import { expect, it, spyOn } from "bun:test";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { safeFetchTransport } from "@crm/db/safe-fetch";
import { inspectSiteRobots } from "../agent/lib/site-robots";
import {
	fetchStaticRobots,
	siteStaticTransport,
} from "../agent/lib/site-static-transport";
import { fakeStaticBudget } from "./site-static-budget-fixture";
import { framedSpawn } from "./site-static-child-fixture";

fakeStaticBudget();

function responseFrame(
	status: number,
	contentType: string | null,
	body: string,
) {
	const data = Buffer.from(
		JSON.stringify({
			version: 1,
			kind: "response",
			status,
			headers: {
				contentType,
				contentEncoding: null,
				contentLength: null,
				location: null,
			},
			body: Buffer.from(body).toString("base64"),
		}),
	);
	return Buffer.concat([
		Buffer.from(data.length.toString(16).padStart(8, "0")),
		data,
	]);
}

for (const status of [204, 205]) {
	for (const media of [null, "text/html"]) {
		it(`robots parent preserves bodyless ${status} with unused media ${media ?? "absent"} and zero data readers`, async () => {
			const lookup = siteStaticTransport.lookup;
			siteStaticTransport.lookup = async () => [
				{ address: "93.184.216.34", family: 4 },
			];
			const spawn = spyOn(childProcess, "spawn").mockImplementation(
				framedSpawn(responseFrame(status, media, "")),
			);
			const readers = spyOn(ReadableStream.prototype, "getReader");
			try {
				const result = await fetchStaticRobots(
					new URL("https://acme.com/robots.txt"),
					new AbortController().signal,
					1000,
				);
				expect(result?.response.status).toBe(status);
				expect(result?.response.body).toBeNull();
				expect(result?.response.headers.get("content-type")).toBe(media);
				expect(
					await inspectSiteRobots(new URL("https://acme.com/private")),
				).toEqual({ outcome: "allowed" });
				expect(readers).not.toHaveBeenCalled();
				expect(spawn).toHaveBeenCalledTimes(2);
			} finally {
				readers.mockRestore();
				spawn.mockRestore();
				siteStaticTransport.lookup = lookup;
			}
		});
	}
}

for (const status of [201, 206]) {
	it(`robots parent evaluates HTTP ${status} rules against the company path`, async () => {
		const lookup = siteStaticTransport.lookup;
		siteStaticTransport.lookup = async () => [
			{ address: "93.184.216.34", family: 4 },
		];
		const spawn = spyOn(childProcess, "spawn").mockImplementation(
			framedSpawn(
				responseFrame(
					status,
					"text/plain",
					"User-agent: *\nAllow: /\nDisallow: /private",
				),
			),
		);
		try {
			expect(
				await inspectSiteRobots(new URL("https://acme.com/private")),
			).toEqual({
				outcome: "refused",
				status: "SKIPPED",
				reason: "robots_disallowed",
				retryable: false,
			});
			expect(spawn).toHaveBeenCalledTimes(1);
		} finally {
			spawn.mockRestore();
			siteStaticTransport.lookup = lookup;
		}
	});
}

it.each([
	"decoded cap",
	"frame cap",
	"extra keys",
	"duplicate keys",
	"high-bit prefix",
	"invalid base64",
	"BOM",
])("robots parent rejects %s IPC and reaps the worker", async (mode) => {
	const lookup = siteStaticTransport.lookup;
	siteStaticTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
	];
	const packet = {
		version: 1,
		kind: "response",
		status: 200,
		headers: {
			contentType: "text/plain",
			contentEncoding: null,
			contentLength: null,
			location: null,
		},
		body:
			mode === "decoded cap"
				? Buffer.alloc(512 * 1024 + 1).toString("base64")
				: "Iw==",
		resource: mode === "extra keys" ? "robots" : undefined,
	};
	if (mode === "invalid base64") packet.body = "Iw";
	let text = JSON.stringify(packet);
	if (mode === "duplicate keys")
		text = text.replace('"version":1', '"version":2,"version":1');
	if (mode === "BOM") text = `\uFEFF${text}`;
	const data = Buffer.from(text),
		prefix = Buffer.from(data.length.toString(16).padStart(8, "0"));
	const frame =
		mode === "frame cap"
			? Buffer.from(
					(Math.ceil((512 * 1024) / 3) * 4 + 32_769)
						.toString(16)
						.padStart(8, "0"),
				)
			: Buffer.concat([
					mode === "high-bit prefix"
						? prefix.map((byte) => byte | 0x80)
						: prefix,
					data,
				]);
	let kills = 0;
	const spawn = spyOn(childProcess, "spawn").mockImplementation(
		framedSpawn(frame, () => kills++),
	);
	try {
		expect(await inspectSiteRobots(new URL("https://acme.com/"))).toEqual({
			outcome: "refused",
			status: "SKIPPED",
			reason: "robots_unreachable",
			retryable: false,
		});
		expect(kills).toBeGreaterThan(0);
	} finally {
		spawn.mockRestore();
		siteStaticTransport.lookup = lookup;
	}
});

it("robots parent kills an oversized frame declaration before waiting for payload or deadline", async () => {
	const lookup = siteStaticTransport.lookup;
	siteStaticTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
	];
	let killed = false;
	const fake = (() => {
		const child = new EventEmitter(),
			stdin = new PassThrough(),
			stdout = new PassThrough();
		stdin.on("finish", () =>
			stdout.write(
				(Math.ceil((512 * 1024) / 3) * 4 + 32_769)
					.toString(16)
					.padStart(8, "0"),
			),
		);
		return Object.assign(child, {
			stdin,
			stdout,
			kill() {
				if (!killed) {
					killed = true;
					stdout.destroy();
					setImmediate(() => child.emit("close", null, "SIGKILL"));
				}
				return true;
			},
		});
	}) as unknown as typeof childProcess.spawn;
	const spawn = spyOn(childProcess, "spawn").mockImplementation(fake);
	try {
		const start = performance.now();
		const result = await inspectSiteRobots(new URL("https://acme.com/"), 1500);
		expect(performance.now() - start).toBeLessThan(500);
		expect(result).toEqual({
			outcome: "refused",
			status: "SKIPPED",
			reason: "robots_unreachable",
			retryable: false,
		});
		expect(killed).toBe(true);
	} finally {
		spawn.mockRestore();
		siteStaticTransport.lookup = lookup;
	}
});

it("uses the isolated robots resource worker instead of shared global fetch", async () => {
	const saved = { ...safeFetchTransport },
		lookup = siteStaticTransport.lookup;
	let unsafe = 0,
		input = "";
	safeFetchTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
	];
	safeFetchTransport.fetch = async () => {
		unsafe++;
		return new Response("User-agent: *\nDisallow: /");
	};
	siteStaticTransport.lookup = async () => [
		{ address: "93.184.216.34", family: 4 },
	];
	const data = Buffer.from(
		JSON.stringify({
			version: 1,
			kind: "response",
			status: 200,
			headers: {
				contentType: "text/plain",
				contentEncoding: null,
				contentLength: null,
				location: null,
			},
			body: Buffer.from("User-agent: *\nAllow: /").toString("base64"),
		}),
	);
	const frame = Buffer.concat([
		Buffer.from(data.length.toString(16).padStart(8, "0")),
		data,
	]);
	const fake = framedSpawn(frame);
	const instrumented = ((
		command: string,
		args: readonly string[],
		options: childProcess.SpawnOptions,
	) => {
		const child = fake(command, args, options);
		child.stdin?.on("data", (bytes: Buffer) => {
			input += bytes.toString();
		});
		return child;
	}) as unknown as typeof childProcess.spawn;
	const spawn = spyOn(childProcess, "spawn").mockImplementation(instrumented);
	try {
		const result = await inspectSiteRobots(new URL("https://acme.com/"));
		expect(unsafe).toBe(0);
		expect(result).toEqual({ outcome: "allowed" });
		expect(spawn).toHaveBeenCalledTimes(1);
		expect(JSON.parse(input)).toMatchObject({
			version: 1,
			resource: "robots",
			url: "https://acme.com/robots.txt",
			address: "93.184.216.34",
			family: 4,
		});
		expect(spawn.mock.calls[0]?.[0]).toBe("/usr/bin/prlimit");
		expect(spawn.mock.calls[0]?.[2]?.env).toEqual({});
	} finally {
		spawn.mockRestore();
		Object.assign(safeFetchTransport, saved);
		siteStaticTransport.lookup = lookup;
	}
});

import childProcess from "node:child_process";
import dns from "node:dns/promises";
import net from "node:net";
import { join, resolve } from "node:path";
import { retryableTransportError } from "@crm/db/safe-fetch";
import { z } from "zod";
import { SITE_EXTRACTION } from "./site-config";
import { SITE_STATIC } from "./site-static-config";
import { SITE_TARGET } from "./site-target-config";
import {
	isPublicSiteAddress,
	siteConnectionAllowed,
} from "./site-target-guard";

export type StaticFetchInit = RequestInit & {
	tls?: { serverName: string };
	timeoutMs?: number;
	resource?: "robots";
};

const directory = resolve("runtime");
const worker = join(directory, "site-static-worker.mjs");
const frameBytes = Math.ceil(SITE_EXTRACTION.documentBytes / 3) * 4 + 32_768;
const headersSchema = z
	.object({
		contentType: z.string().max(16_384).nullable(),
		contentEncoding: z.string().max(16_384).nullable(),
		contentLength: z.string().max(16_384).nullable(),
		location: z.string().max(16_384).nullable(),
	})
	.strict();
const packetSchema = z.discriminatedUnion("kind", [
	z
		.object({
			version: z.literal(1),
			kind: z.literal("response"),
			status: z.number().int().min(200).max(599),
			headers: headersSchema,
			body: z.string().max(frameBytes),
		})
		.strict(),
	z
		.object({
			version: z.literal(1),
			kind: z.literal("error"),
			code: z.string().regex(/^[A-Z_0-9]{1,80}$/u),
		})
		.strict(),
]);

const reservedRequests = new WeakMap<StaticFetchInit, string>();

async function workerFetch(url: URL, init: StaticFetchInit): Promise<Response> {
	const reservedUrl = reservedRequests.get(init);
	reservedRequests.delete(init);
	if (reservedUrl === undefined || reservedUrl !== url.href)
		throw new Error("worker_request_invalid");
	init.signal?.throwIfAborted();
	const bodyBytes =
		init.resource === "robots"
			? SITE_TARGET.robotsBytes
			: SITE_EXTRACTION.documentBytes;
	const frameBytes = Math.ceil(bodyBytes / 3) * 4 + 32_768;
	const pinned = new URL(reservedUrl);
	const address = pinned.hostname.replace(/^\[|\]$/gu, "");
	const target = new URL(pinned);
	const hostname = init.tls?.serverName;
	if (!hostname || net.isIP(hostname) || !isPublicSiteAddress(address))
		throw new Error("worker_request_invalid");
	target.hostname = hostname;
	const timeoutMs = Math.max(
		1,
		Math.min(init.timeoutMs ?? SITE_STATIC.timeoutMs, SITE_STATIC.timeoutMs),
	);
	const input = Buffer.from(
		JSON.stringify({
			version: 1,
			resource: init.resource,
			url: target.href,
			address,
			family: net.isIP(address),
			timeoutMs,
		}),
	);
	if (input.byteLength > 16_384) throw new Error("worker_request_invalid");
	const child = childProcess.spawn(
		"/usr/bin/prlimit",
		[
			"--as=2147483648",
			"--nofile=64",
			"--core=0",
			"--fsize=0",
			"--cpu=10",
			"--",
			"/usr/local/bin/node",
			"--permission",
			`--allow-fs-read=${worker}`,
			"--max-old-space-size=32",
			"--max-semi-space-size=2",
			"--disallow-code-generation-from-strings",
			worker,
		],
		{
			cwd: directory,
			env: Object.create(null),
			stdio: ["pipe", "pipe", "ignore"],
			shell: false,
		},
	);
	let spawnError: Error | undefined;
	const closed = new Promise<number | null>((resolve) => {
		child.once("error", (error) => {
			spawnError = error;
		});
		child.once("close", (code) => resolve(code));
	});
	const kill = () => {
		child.kill("SIGKILL");
	};
	child.stdin.on("error", kill);
	init.signal?.addEventListener("abort", kill, { once: true });
	const timer = setTimeout(kill, timeoutMs);
	try {
		init.signal?.throwIfAborted();
		child.stdin.write(input);
		child.stdin.end();
		const chunks: Uint8Array[] = [];
		let bytes = 0;
		let length: number | undefined;
		let prefix = Buffer.alloc(0);
		for await (const chunk of child.stdout) {
			init.signal?.throwIfAborted();
			bytes += chunk.byteLength;
			if (bytes > frameBytes + 8) throw new Error("worker_frame_invalid");
			chunks.push(chunk);
			if (length === undefined) {
				prefix = Buffer.concat([prefix, chunk.subarray(0, 8 - prefix.length)]);
				if (prefix.length === 8) {
					if (!/^[0-9a-f]{8}$/u.test(prefix.toString("latin1")))
						throw new Error("worker_frame_invalid");
					length = Number.parseInt(prefix.toString("latin1"), 16);
					if (length > frameBytes || length === 0)
						throw new Error("worker_frame_invalid");
				}
			}
			if (length !== undefined && bytes > length + 8)
				throw new Error("worker_frame_invalid");
		}
		if (
			(await closed) !== 0 ||
			spawnError ||
			length === undefined ||
			bytes !== length + 8
		)
			throw new Error("worker_frame_invalid");
		init.signal?.throwIfAborted();
		const data = new TextDecoder("utf-8", {
			fatal: true,
			ignoreBOM: true,
		}).decode(Buffer.concat(chunks).subarray(8));
		const parsed = JSON.parse(data);
		if (JSON.stringify(parsed) !== data)
			throw new Error("worker_frame_invalid");
		const packet = packetSchema.parse(parsed);
		if (packet.kind === "error")
			throw Object.assign(new Error("worker_refused"), { code: packet.code });
		const body = Buffer.from(packet.body, "base64");
		if (body.byteLength > bodyBytes || body.toString("base64") !== packet.body)
			throw new Error("worker_frame_invalid");
		const headers = new Headers();
		for (const [name, value] of [
			["content-type", packet.headers.contentType],
			["content-encoding", packet.headers.contentEncoding],
			["content-length", packet.headers.contentLength],
			["location", packet.headers.location],
		]) {
			if (name && value !== null && value !== undefined)
				headers.set(name, value);
		}
		return new Response(
			packet.status === 204 || packet.status === 205 || packet.status === 304
				? null
				: body,
			{ status: packet.status, headers },
		);
	} finally {
		clearTimeout(timer);
		init.signal?.removeEventListener("abort", kill);
		kill();
		child.stdin.destroy();
		child.stdout.destroy();
		await closed;
	}
}

async function reserveStaticGet(): Promise<boolean> {
	try {
		const { reserveSiteGet } = await import("./site-read-budget");
		return await reserveSiteGet();
	} catch {
		return false;
	}
}

async function reserveStaticAttempt(): Promise<boolean> {
	const reserve = siteStaticTransport.reserve;
	try {
		if (reserve !== reserveStaticGet) {
			if (process.env.NODE_ENV !== "test") return false;
			const module = ["bun", "test"].join(":");
			const { expect }: { expect: { hasAssertions(): void } } = await import(
				module
			);
			expect.hasAssertions();
		}
		return (await reserve()) === true;
	} catch {
		return false;
	}
}

export const siteStaticTransportDefaults = Object.freeze({
	lookup: (hostname: string) => dns.lookup(hostname, { all: true }),
	fetch: workerFetch,
	reserve: reserveStaticGet,
});

export const siteStaticTransport = { ...siteStaticTransportDefaults };

async function fetchStaticResource(
	target: URL,
	signal: AbortSignal,
	timeoutMs: number,
	resource?: "robots",
) {
	target = new URL(target);
	signal.throwIfAborted();
	if (
		!siteConnectionAllowed(target, target) ||
		target.hostname.endsWith(".") ||
		target.hash
	)
		return null;
	const addresses = await siteStaticTransport
		.lookup(target.hostname)
		.catch(() => {
			throw Object.assign(new Error("resolution_failed"), {
				code: "RESOLUTION_FAILED",
			});
		});
	signal.throwIfAborted();
	if (!addresses.length)
		throw Object.assign(new Error("resolution_failed"), {
			code: "RESOLUTION_FAILED",
		});
	if (
		!addresses.every(
			({ address, family }) =>
				isPublicSiteAddress(address) && net.isIP(address) === family,
		)
	)
		return null;
	let lastError: unknown;
	const attempted = new Set<string>();
	for (const { address } of addresses) {
		signal.throwIfAborted();
		const url = new URL(target);
		url.hostname = net.isIPv6(address) ? `[${address}]` : address;
		if (attempted.has(url.hostname)) continue;
		if (attempted.size === SITE_STATIC.addressAttempts) break;
		attempted.add(url.hostname);
		if (!(await reserveStaticAttempt()))
			throw Object.assign(new Error("site_get_refused"), {
				code: "SITE_GET_REFUSED",
			});
		signal.throwIfAborted();
		const init: StaticFetchInit = Object.freeze({
			resource,
			method: "GET",
			redirect: "manual",
			signal,
			timeoutMs,
			tls: Object.freeze({ serverName: target.hostname }),
			headers: {
				host: target.host,
				"user-agent": SITE_TARGET.userAgent,
				"accept-encoding": "identity",
			},
		});
		reservedRequests.set(init, url.href);
		try {
			const response = await siteStaticTransport.fetch(url, init);
			if (signal.aborted) {
				void response.body?.cancel().catch(() => {});
				signal.throwIfAborted();
			}
			return { response, url: target };
		} catch (error) {
			if (
				signal.aborted ||
				!(error instanceof Error) ||
				!retryableTransportError(error)
			)
				throw error;
			lastError = error;
		} finally {
			reservedRequests.delete(init);
		}
	}
	throw lastError;
}

export function fetchStaticDocument(
	target: URL,
	signal: AbortSignal,
	timeoutMs: number,
) {
	return fetchStaticResource(target, signal, timeoutMs);
}

export function fetchStaticRobots(
	target: URL,
	signal: AbortSignal,
	timeoutMs: number,
) {
	return fetchStaticResource(target, signal, timeoutMs, "robots");
}

import dns from "node:dns/promises";
import net from "node:net";
import { SAFE_FETCH } from "./safe-fetch-config";

const MAX_REDIRECTS = 3;

export type PinnedFetchInit = RequestInit & { tls?: { serverName: string } };

const DEFAULT_TIMEOUT_MS = 5_000;

export function isBlockedAddress(ip: string): boolean {
	const groups = ip.includes(":") ? expandIPv6(ip) : null;

	if (groups) {
		const marker = groups[5];
		if (
			groups.slice(0, 5).every((group) => group === 0) &&
			(marker === 0xffff || marker === 0)
		) {
			const high = groups[6] ?? 0;
			const low = groups[7] ?? 0;
			return isBlockedIPv4(high >> 8, high & 0xff, low >> 8, low & 0xff);
		}

		const first = groups[0] ?? 0;
		return (
			(first === 0x64 &&
				groups[1] === 0xff9b &&
				groups.slice(2, 6).every((group) => group === 0)) ||
			first === 0x2002 ||
			(first === 0x2001 && groups[1] === 0) ||
			(first & 0xfe00) === 0xfc00 ||
			(first & 0xffc0) === 0xfe80 ||
			(first & 0xff00) === 0xff00
		);
	}

	if (net.isIPv4(ip)) {
		const [a = 0, b = 0, c = 0, d = 0] = ip.split(".").map(Number);
		return isBlockedIPv4(a, b, c, d);
	}

	return true;
}

function isBlockedIPv4(a: number, b: number, c: number, d: number): boolean {
	return (
		a === 0 ||
		a === 10 ||
		a === 127 ||
		(a === 169 && b === 254) ||
		(a === 172 && b >= 16 && b <= 31) ||
		(a === 192 && b === 168) ||
		(a === 192 && b === 0 && c === 0 && d !== 9 && d !== 10) ||
		(a === 100 && b >= 64 && b <= 127) ||
		(a === 198 && (b === 18 || b === 19)) ||
		a >= 224
	);
}

function expandIPv6(ip: string): number[] | null {
	let text = (ip.split("%")[0] ?? "").toLowerCase();

	const embedded: number[] = [];
	const lastColon = text.lastIndexOf(":");
	const tail = text.slice(lastColon + 1);
	if (tail.includes(".")) {
		if (!net.isIPv4(tail)) return null;
		const [a = 0, b = 0, c = 0, d = 0] = tail.split(".").map(Number);
		embedded.push((a << 8) | b, (c << 8) | d);
		text = text.slice(0, lastColon + 1);
	}

	const [headText = "", runText, extra] = text.split("::");
	if (extra !== undefined) return null;

	const parse = (part: string) =>
		part
			.split(":")
			.filter((group) => group !== "")
			.map((group) =>
				/^[0-9a-f]{1,4}$/.test(group) ? Number.parseInt(group, 16) : Number.NaN,
			);

	const head = parse(headText);
	const run = runText === undefined ? [] : parse(runText);
	const missing = 8 - head.length - run.length - embedded.length;
	if (runText !== undefined && missing < 0) return null;

	const fill = runText === undefined ? [] : Array<number>(missing).fill(0);
	const groups = [...head, ...fill, ...run, ...embedded];
	if (groups.length !== 8 || groups.some((group) => Number.isNaN(group)))
		return null;

	return groups;
}

export const safeFetchTransport = {
	lookup: (hostname: string) => dns.lookup(hostname, { all: true }),
	fetch: (url: URL, init: PinnedFetchInit) => fetch(url, init),
};

export function retryableTransportError(error: Error): boolean {
	if (!("code" in error)) return false;
	return SAFE_FETCH.retryableTransportErrors.some(
		(code) => code === error.code,
	);
}

async function resolvePublicAddresses(
	hostname: string,
	timeoutMs: number,
	throwOnError = false,
): Promise<string[] | null> {
	const literal = hostname.replace(/^\[|\]$/g, "");
	if (net.isIP(literal)) return isBlockedAddress(literal) ? null : [literal];

	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		const addresses = await Promise.race([
			safeFetchTransport.lookup(hostname),
			new Promise<never>((_, reject) => {
				timer = setTimeout(
					() => reject(new Error(`${hostname} did not resolve in time`)),
					timeoutMs,
				);
			}),
		]);

		if (!addresses.length) throw new Error(`${hostname} has no addresses`);
		return addresses.every((address) => !isBlockedAddress(address.address))
			? addresses.map((address) => address.address)
			: null;
	} catch (error) {
		if (throwOnError) throw error;
		return null;
	} finally {
		clearTimeout(timer);
	}
}

export async function resolvesToPublicHost(
	hostname: string,
	timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<boolean> {
	return (await resolvePublicAddresses(hostname, timeoutMs)) !== null;
}

function pinTo(target: URL, address: string): PinnedFetchInit & { url: URL } {
	const url = new URL(target);
	url.hostname = net.isIPv6(address) ? `[${address}]` : address;
	return {
		url,
		headers: { host: target.host },
		tls:
			target.protocol === "https:"
				? { serverName: target.hostname }
				: undefined,
	};
}

export async function safeFetch(
	url: string,
	{
		method = "GET",
		timeoutMs = DEFAULT_TIMEOUT_MS,
		headers,
		targetPolicy,
		addressPolicy,
		redirect = "follow",
		throwOnError = false,
		signal: callerSignal,
	}: {
		method?: "GET" | "HEAD";
		timeoutMs?: number;
		headers?: Record<string, string>;
		targetPolicy?: (target: URL) => boolean;
		addressPolicy?: (address: string) => boolean;
		redirect?: "follow" | "manual";
		throwOnError?: boolean;
		signal?: AbortSignal;
	} = {},
): Promise<{ response: Response; url: URL } | null> {
	let target: URL;
	try {
		target = new URL(url);
	} catch {
		return null;
	}

	for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
		if (callerSignal?.aborted) return null;
		if (targetPolicy && !targetPolicy(new URL(target))) return null;
		if (target.protocol !== "https:" && target.protocol !== "http:")
			return null;
		const addresses = await resolvePublicAddresses(
			target.hostname,
			timeoutMs,
			throwOnError,
		);
		if (!addresses) return null;
		if (callerSignal?.aborted) return null;
		if (addressPolicy && !addresses.every(addressPolicy)) return null;

		const isLiteral = net.isIP(target.hostname.replace(/^\[|\]$/g, "")) !== 0;
		const timeout = AbortSignal.timeout(timeoutMs);
		const signal = callerSignal
			? AbortSignal.any([callerSignal, timeout])
			: timeout;
		let response: Response | null = null;
		let lastError: unknown;
		for (const address of isLiteral ? [null] : addresses) {
			if (signal.aborted) return null;
			const pinned = address ? pinTo(target, address) : null;
			try {
				response = await safeFetchTransport.fetch(pinned?.url ?? target, {
					method,
					signal,
					redirect: "manual",
					tls: pinned?.tls,
					headers: {
						"user-agent": "Mozilla/5.0 (compatible; CRM/1.0)",
						...headers,
						...pinned?.headers,
					},
				});
				break;
			} catch (error) {
				if (
					throwOnError &&
					(!(error instanceof Error) || !retryableTransportError(error))
				)
					throw error;
				lastError = error;
			}
		}
		if (!response) {
			if (throwOnError) throw lastError;
			return null;
		}

		const location = response.headers.get("location");
		if (
			redirect === "follow" &&
			response.status >= 300 &&
			response.status < 400 &&
			location
		) {
			await response.body?.cancel();
			try {
				target = new URL(location, target);
			} catch {
				return null;
			}
			continue;
		}

		return { response, url: target };
	}

	return null;
}

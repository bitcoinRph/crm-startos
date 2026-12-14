import { retryableTransportError } from "@crm/db/safe-fetch";
import { SITE_EXTRACTION } from "./site-config";
import { inspectSiteRobots } from "./site-robots";
import { SITE_STATIC } from "./site-static-config";
import { fetchStaticDocument } from "./site-static-transport";
import { SITE_TARGET } from "./site-target-config";
import {
	normalizeSiteTarget,
	siteConnectionAllowed,
} from "./site-target-guard";

function refuse(
	reason:
		| "target_invalid"
		| "address_not_public"
		| "redirect_refused"
		| "redirect_limit"
		| "page_missing"
		| "http_unavailable"
		| "http_refused"
		| "certificate_invalid"
		| "transport_failed"
		| "request_uncertain"
		| "media_refused"
		| "content_encoding_refused"
		| "body_too_large"
		| "encoding_invalid"
		| "deadline_exceeded"
		| "deadline_invalid"
		| "cancelled",
	retryable = false,
) {
	return {
		outcome: "refused",
		status: retryable ? "FAILED" : "SKIPPED",
		reason,
		retryable,
	} as const;
}

function pageAllowed(target: URL, company: URL) {
	return (
		siteConnectionAllowed(target, company) &&
		target.origin === company.origin &&
		!target.hostname.endsWith(".") &&
		!target.hash
	);
}

function redirectTarget(
	location: string,
	current: URL,
	company: URL,
): URL | null {
	if (/[\s\\]/u.test(location)) return null;
	if (
		/^(?:[a-z][a-z\d+.-]*:)?\/\//iu.test(location) &&
		!/^(?:https:)?\/\/[^/?#:\s\\%@]+(?:[/?#]|$)/iu.test(location)
	)
		return null;
	try {
		const target = new URL(location, current);
		return pageAllowed(target, company) ? target : null;
	} catch {
		return null;
	}
}

function documentTarget(input: string, companyUrl?: string) {
	const home = companyUrl ?? input;
	if (!/^https:\/\/[^/?#:\s\\%@]+\/?$/iu.test(home)) return null;
	const company = normalizeSiteTarget(home);
	if (
		!company ||
		new URL(home).hostname.endsWith(".") ||
		!siteConnectionAllowed(company, company)
	)
		return null;
	const page = companyUrl ? redirectTarget(input, company, company) : company;
	if (!page || (companyUrl && page.href !== input)) return null;
	return { company, page };
}

async function readDocument(
	input: string,
	signal: AbortSignal,
	timeoutMs: number,
	companyUrl?: string,
) {
	const initial = documentTarget(input, companyUrl);
	if (!initial) return refuse("target_invalid");
	const { company, page } = initial;
	let target = page;
	for (let hop = 0; hop <= SITE_TARGET.robotsRedirects; hop++) {
		signal.throwIfAborted();
		if (!pageAllowed(target, company)) return refuse("redirect_refused");
		const admission = await inspectSiteRobots(target, timeoutMs, signal);
		signal.throwIfAborted();
		if (admission.outcome !== "allowed") return admission;
		const result = await fetchStaticDocument(target, signal, timeoutMs);
		if (signal.aborted) {
			void result?.response.body?.cancel().catch(() => {});
			signal.throwIfAborted();
		}
		if (!result) return refuse("address_not_public");
		const response = result.response;
		const contentEncoding = response.headers.get("content-encoding");
		if (
			contentEncoding !== null &&
			contentEncoding.trim().toLowerCase() !== "identity"
		) {
			void response.body?.cancel().catch(() => {});
			return refuse("content_encoding_refused");
		}
		if (response.status >= 300 && response.status < 400) {
			void response.body?.cancel().catch(() => {});
			if (hop === SITE_TARGET.robotsRedirects) return refuse("redirect_limit");
			const location = response.headers.get("location");
			const next =
				location &&
				SITE_TARGET.redirectStatuses.some(
					(status) => status === response.status,
				)
					? redirectTarget(location, target, company)
					: null;
			if (!next) return refuse("redirect_refused");
			target = next;
			continue;
		}
		if (response.status !== 200) {
			void response.body?.cancel().catch(() => {});
			if (response.status === 404 || response.status === 410)
				return refuse("page_missing");
			if (
				response.status === 429 ||
				(response.status >= 500 && response.status <= 599)
			)
				return refuse("http_unavailable", true);
			return refuse("http_refused");
		}
		if (
			!/^text\/html\s*(?:;\s*charset\s*=\s*(?:utf-?8|"utf-?8")\s*)?$/iu.test(
				response.headers.get("content-type") ?? "",
			)
		) {
			void response.body?.cancel().catch(() => {});
			return refuse("media_refused");
		}
		if (
			Number(response.headers.get("content-length")) >
			SITE_EXTRACTION.documentBytes
		) {
			void response.body?.cancel().catch(() => {});
			return refuse("body_too_large");
		}
		const stream = response.body?.getReader();
		const cancel = () => {
			void stream?.cancel().catch(() => {});
		};
		signal.addEventListener("abort", cancel, { once: true });
		const chunks: string[] = [];
		const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
		let bytes = 0;
		let complete = false;
		try {
			while (stream) {
				signal.throwIfAborted();
				const chunk = await stream.read();
				signal.throwIfAborted();
				bytes += chunk.value?.byteLength ?? 0;
				if (bytes > SITE_EXTRACTION.documentBytes)
					return refuse("body_too_large");
				try {
					chunks.push(decoder.decode(chunk.value, { stream: !chunk.done }));
				} catch {
					return refuse("encoding_invalid");
				}
				if (chunk.done) {
					complete = true;
					break;
				}
			}
			const html = chunks.join("").replace(/^\uFEFF/u, "");
			return {
				outcome: "read",
				html,
				finalUrl: result.url.href,
				bytes,
			} as const;
		} finally {
			signal.removeEventListener("abort", cancel);
			if (!complete) void stream?.cancel().catch(() => {});
			stream?.releaseLock();
		}
	}
	return refuse("redirect_limit");
}

export async function readStaticSite(
	input: string,
	options: {
		timeoutMs?: number;
		signal?: AbortSignal;
		companyUrl?: string;
	} = {},
) {
	if (options.signal?.aborted) return refuse("cancelled");
	if (
		!Number.isSafeInteger(options.timeoutMs ?? SITE_STATIC.timeoutMs) ||
		(options.timeoutMs ?? SITE_STATIC.timeoutMs) <= 0
	)
		return refuse("deadline_invalid");
	const timeoutMs = Math.min(
		options.timeoutMs ?? SITE_STATIC.timeoutMs,
		SITE_STATIC.timeoutMs,
	);
	const controller = new AbortController();
	let cancelled = false;
	const cancel = () => {
		if (controller.signal.aborted) return;
		cancelled = true;
		controller.abort();
	};
	options.signal?.addEventListener("abort", cancel, { once: true });
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	let onAbort: () => void = () => {};
	try {
		const aborted = new Promise<never>((_, reject) => {
			onAbort = () => reject(new Error("read_aborted"));
			controller.signal.addEventListener("abort", onAbort, { once: true });
		});
		return await Promise.race([
			aborted,
			readDocument(input, controller.signal, timeoutMs, options.companyUrl),
		]);
	} catch (error) {
		if (cancelled) return refuse("cancelled");
		if (controller.signal.aborted) return refuse("deadline_exceeded");
		if (error instanceof Error && "code" in error) {
			switch (error.code) {
				case "SITE_GET_REFUSED":
					return {
						outcome: "refused",
						status: "PENDING",
						reason: "site_get_refused",
						retryable: false,
					} as const;
				case "RESOLUTION_FAILED":
					return refuse("transport_failed", true);
				case "REQUEST_UNCERTAIN":
					return refuse("request_uncertain");
				case "CONTENT_ENCODING_REFUSED":
					return refuse("content_encoding_refused");
				case "MEDIA_REFUSED":
					return refuse("media_refused");
				case "BODY_TOO_LARGE":
					return refuse("body_too_large");
				case "ENCODING_INVALID":
					return refuse("encoding_invalid");
				case "DEADLINE_EXCEEDED":
					return refuse("deadline_exceeded");
			}
		}
		if (
			error instanceof Error &&
			"code" in error &&
			SITE_TARGET.certificateErrors.some((code) => code === error.code)
		)
			return refuse("certificate_invalid");
		return refuse(
			"transport_failed",
			error instanceof Error && retryableTransportError(error),
		);
	} finally {
		clearTimeout(timer);
		options.signal?.removeEventListener("abort", cancel);
		controller.signal.removeEventListener("abort", onAbort);
	}
}

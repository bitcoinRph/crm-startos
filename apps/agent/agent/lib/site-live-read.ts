import { createRequire } from "node:module";
import { retryableTransportError } from "@crm/db/safe-fetch";
import { z } from "zod";
import { SITE_LIVE_READ } from "./site-config";
import { SITE_CRAWL4AI } from "./site-crawl4ai-config";
import { siteTargetGuardSelfCheck } from "./site-target-guard";

export type ApprovedSiteReader = {
	kind: "crawl4ai" | "static";
	recordId: string;
	version?: string;
	evidenceFingerprint?: string;
};

export type SiteLiveReadConditions = {
	provider: string | undefined;
	readerKind: string | undefined;
	entry: ApprovedSiteReader | undefined;
	ownerApproval: string | undefined;
	targetGuard: "unavailable" | "failed" | "passed";
	healthVersion?: string;
};

export type SiteReader = {
	readonly id: string;
	health?(): Promise<{ version: string }>;
	read(url: URL): Promise<
		| {
				outcome: "page";
				requestedUrl: string;
				finalUrl: string;
				status: number;
				html: string;
				markdown?: string;
		  }
		| { outcome: "refused"; reason: string }
		| { outcome: "failed"; reason: string; retryable: boolean }
	>;
};

export function siteLiveReadMissingConditions(
	conditions: SiteLiveReadConditions,
): string[] {
	const missing: string[] = [];
	if (conditions.provider !== "SITE") missing.push("provider_not_site");
	if (!conditions.readerKind) missing.push("reader_missing");
	else if (!["crawl4ai", "static"].includes(conditions.readerKind))
		missing.push("reader_kind_unsupported");
	if (!conditions.entry) missing.push("approved_reader_entry_missing");
	else {
		if (
			conditions.readerKind &&
			["crawl4ai", "static"].includes(conditions.readerKind) &&
			conditions.entry.kind !== conditions.readerKind
		)
			missing.push("approved_reader_kind_mismatch");
		if (!conditions.entry.recordId.trim())
			missing.push("approved_record_missing");
	}
	if (!conditions.ownerApproval?.trim()) missing.push("owner_approval_missing");
	else if (
		conditions.entry?.recordId.trim() &&
		conditions.ownerApproval !== conditions.entry.recordId
	)
		missing.push("owner_approval_record_mismatch");
	if (conditions.targetGuard === "unavailable")
		missing.push("target_guard_unavailable");
	if (conditions.targetGuard === "failed")
		missing.push("target_guard_self_check_failed");
	if (
		conditions.readerKind === "crawl4ai" &&
		conditions.entry?.kind === "crawl4ai"
	) {
		if (!conditions.entry.version?.trim())
			missing.push("browser_version_missing");
		else if (!conditions.healthVersion)
			missing.push("browser_health_version_missing");
		else if (conditions.healthVersion !== conditions.entry.version)
			missing.push("browser_version_drift");
		if (
			!SITE_LIVE_READ.evidenceFingerprint.test(
				conditions.entry.evidenceFingerprint ?? "",
			)
		)
			missing.push("browser_evidence_fingerprint_missing_or_invalid");
	}
	return missing;
}

async function fakeSiteReaderEnabled(reader: SiteReader): Promise<boolean> {
	return reader.id === "fake" && testRunnerEnabled();
}

const crawl4aiConfig = z.strictObject({
	origin: z.string().refine((origin) => {
		const match = SITE_CRAWL4AI.origin.exec(origin);
		return match !== null && (!match[2] || Number(match[2]) <= 65535);
	}),
	token: z
		.string()
		.min(16)
		.max(SITE_CRAWL4AI.tokenBytes)
		.refine((token) => !/[^\x21-\x7e]/.test(token)),
});

const crawl4aiInlineInput = z.strictObject({
	fetchedUrl: z
		.string()
		.max(SITE_CRAWL4AI.urlBytes)
		.refine((value) => {
			try {
				const url = new URL(value);
				return (
					url.protocol === "https:" &&
					!url.username &&
					!url.password &&
					!value.includes("#") &&
					url.href === value
				);
			} catch {
				return false;
			}
		}),
	html: z
		.string()
		.max(SITE_CRAWL4AI.documentBytes)
		.refine(
			(value) =>
				Buffer.byteLength(value) <= SITE_CRAWL4AI.documentBytes &&
				Buffer.from(value).toString("utf8") === value,
		),
});

export type Crawl4aiInlineInput = z.infer<typeof crawl4aiInlineInput>;

const crawl4aiResponse = z.object({
	success: z.boolean(),
	results: z.tuple([
		z.object({
			success: z.boolean(),
			url: z.string(),
			html: z.string(),
			cleaned_html: z.string(),
			markdown: z
				.object({
					raw_markdown: z
						.string()
						.refine((value) => Buffer.from(value).toString("utf8") === value),
				})
				.optional(),
			status_code: z.number().int().min(100).max(599),
			redirected_url: z.string().nullable(),
			error_message: z.string(),
		}),
	]),
});

type Crawl4aiConfig = z.infer<typeof crawl4aiConfig>;
type ReaderFailure = { outcome: "failed"; reason: string; retryable: boolean };
type ReaderRefusal = { outcome: "refused"; reason: string };
type ReaderBinding = {
	kind: "crawl4ai";
	offline: boolean;
	configured: boolean;
};
const readerBindings = new WeakMap<SiteReader, ReaderBinding>();
let crawl4aiInFlight = 0;

function readerFailure(reason: string, retryable = false): ReaderFailure {
	return { outcome: "failed", reason, retryable };
}

async function testRunnerEnabled(): Promise<boolean> {
	if (process.env.NODE_ENV !== "test") return false;
	try {
		const { expect }: { expect: { hasAssertions(): void } } = createRequire(
			import.meta.url,
		)("bun:test");
		expect.hasAssertions();
		return true;
	} catch {
		return false;
	}
}

async function crawl4aiRequest(
	config: Crawl4aiConfig,
	request: { route: "/health" } | { route: "/crawl"; html: string },
	callerSignal?: AbortSignal,
): Promise<
	{ outcome: "response"; text: string } | ReaderFailure | ReaderRefusal
> {
	const { route } = request;
	const requestBody =
		request.route === "/crawl"
			? JSON.stringify({
					urls: [`raw:${SITE_CRAWL4AI.rawPrefix}${request.html}`],
					browser_config: {},
					crawler_config: { type: "CrawlerRunConfig", params: {} },
				})
			: undefined;
	if (
		requestBody !== undefined &&
		Buffer.byteLength(requestBody) > SITE_CRAWL4AI.requestBytes
	)
		return {
			outcome: "refused",
			reason: "Crawl4AI exceeded safe request limits.",
		};
	if (crawl4aiInFlight >= SITE_CRAWL4AI.concurrency)
		return readerFailure("Crawl4AI is busy.", true);
	crawl4aiInFlight++;
	const controller = new AbortController();
	const signal = callerSignal
		? AbortSignal.any([controller.signal, callerSignal])
		: controller.signal;
	const timer = setTimeout(() => controller.abort(), SITE_CRAWL4AI.timeoutMs);
	let stream: ReadableStreamDefaultReader<Uint8Array> | undefined;
	try {
		try {
			signal.throwIfAborted();
			const response = await fetch(`${config.origin}${route}`, {
				method: route === "/health" ? "GET" : "POST",
				headers: {
					authorization: `Bearer ${config.token}`,
					accept: "application/json",
					"content-type": "application/json",
				},
				body: requestBody,
				redirect: "manual",
				signal,
			});
			signal.throwIfAborted();
			if (response.status >= 300 && response.status < 400) {
				await response.body?.cancel();
				return readerFailure("Crawl4AI redirects are not allowed.");
			}
			if (response.status !== 200) {
				await response.body?.cancel();
				return readerFailure(
					"Crawl4AI rejected the request.",
					[429, 503, 504].includes(response.status),
				);
			}
			if (
				route === "/crawl" &&
				response.headers
					.get("content-type")
					?.split(";", 1)[0]
					?.trim()
					.toLowerCase() !== "application/json"
			) {
				await response.body?.cancel();
				return readerFailure("Crawl4AI returned an invalid response.");
			}
			const declaredLength = response.headers.get("content-length");
			if (
				declaredLength !== null &&
				(!/^\d+$/.test(declaredLength) ||
					Number(declaredLength) > SITE_CRAWL4AI.responseBytes)
			) {
				await response.body?.cancel();
				return readerFailure("Crawl4AI exceeded safe response limits.");
			}
			stream = response.body?.getReader();
			if (!stream)
				return readerFailure("Crawl4AI returned an invalid response.");
			const body = new Uint8Array(SITE_CRAWL4AI.responseBytes);
			let bytes = 0;
			while (true) {
				const chunk = await stream.read();
				signal.throwIfAborted();
				if (chunk.done) break;
				if (chunk.value.byteLength > body.byteLength - bytes) {
					await stream.cancel();
					return readerFailure("Crawl4AI exceeded safe response limits.");
				}
				body.set(chunk.value, bytes);
				bytes += chunk.value.byteLength;
			}
			try {
				return {
					outcome: "response",
					text: new TextDecoder("utf-8", { fatal: true }).decode(
						body.subarray(0, bytes),
					),
				};
			} catch {
				return readerFailure("Crawl4AI returned an invalid response.");
			}
		} catch (error) {
			return readerFailure(
				"Crawl4AI did not answer.",
				signal.aborted ||
					(error instanceof Error && "code" in error
						? retryableTransportError(error)
						: true),
			);
		} finally {
			clearTimeout(timer);
			crawl4aiInFlight--;
			stream?.releaseLock();
		}
	} catch {
		return readerFailure("Crawl4AI returned an invalid response.");
	}
}

function createCrawl4aiReader(input: Crawl4aiConfig, offline: boolean) {
	const parsed = crawl4aiConfig.safeParse(input);
	const config = parsed.success ? parsed.data : null;
	const reader: SiteReader = Object.freeze({
		id: "crawl4ai",
		async read(): ReturnType<SiteReader["read"]> {
			return {
				outcome: "refused",
				reason: "Crawl4AI direct URL reads are disabled.",
			};
		},
	});
	readerBindings.set(reader, {
		kind: "crawl4ai",
		offline,
		configured: config !== null,
	});
	const access = siteReaderAccess(reader);
	return {
		...access,
		async processInline(
			input: Crawl4aiInlineInput,
			options: { signal?: AbortSignal } = {},
		): ReturnType<SiteReader["read"]> {
			const ready = await access.ready();
			if (!ready.ok || !config)
				return {
					outcome: "refused",
					reason: ready.ok ? SITE_CRAWL4AI.refusal : ready.reason,
				};
			const document = crawl4aiInlineInput.safeParse(input);
			if (
				!document.success ||
				(offline &&
					!new URL(document.data.fetchedUrl).hostname.endsWith(".test"))
			)
				return {
					outcome: "refused",
					reason: "Crawl4AI requires a prefetched HTTPS document.",
				};
			const { fetchedUrl, html } = document.data;
			if (html.includes(config.token) || fetchedUrl.includes(config.token))
				return {
					outcome: "refused",
					reason: "Crawl4AI received unsafe content.",
				};
			const raw = `raw:${SITE_CRAWL4AI.rawPrefix}${html}`;
			const result = await crawl4aiRequest(
				config,
				{ route: "/crawl", html },
				options.signal,
			);
			if (result.outcome !== "response") return result;
			try {
				const parsed = crawl4aiResponse.safeParse(JSON.parse(result.text));
				if (!parsed.success)
					return readerFailure("Crawl4AI returned an invalid response.");
				const page = parsed.data.results[0];
				if (
					[
						page.url,
						page.html,
						page.cleaned_html,
						page.markdown?.raw_markdown ?? "",
						page.redirected_url ?? "",
						page.error_message,
					].some((value) => value.includes(config.token))
				)
					return readerFailure("Crawl4AI returned unsafe content.");
				if (!parsed.data.success || !page.success)
					return readerFailure(
						"Crawl4AI could not read the page.",
						[429, 503, 504].includes(page.status_code),
					);
				if (page.status_code !== 200 || page.error_message !== "")
					return readerFailure("Crawl4AI returned an invalid response.");
				if (page.url !== raw || page.redirected_url !== null)
					return readerFailure("Crawl4AI returned an unexpected page address.");
				if (
					Buffer.byteLength(page.html) >
						SITE_CRAWL4AI.documentBytes +
							(page.html.startsWith(SITE_CRAWL4AI.rawPrefix)
								? Buffer.byteLength(SITE_CRAWL4AI.rawPrefix)
								: 0) ||
					Buffer.byteLength(page.cleaned_html) > SITE_CRAWL4AI.documentBytes ||
					(page.markdown &&
						Buffer.byteLength(page.markdown.raw_markdown) >
							SITE_CRAWL4AI.markdownBytes)
				)
					return readerFailure("Crawl4AI exceeded safe response limits.");
				if (page.html !== `${SITE_CRAWL4AI.rawPrefix}${html}`)
					return readerFailure("Crawl4AI returned an invalid response.");
				const output = {
					outcome: "page",
					requestedUrl: fetchedUrl,
					finalUrl: fetchedUrl,
					status: page.status_code,
					html,
				} as const;
				if (page.markdown)
					return { ...output, markdown: page.markdown.raw_markdown };
				return output;
			} catch {
				return readerFailure("Crawl4AI returned an invalid response.");
			}
		},
		async health(): Promise<
			{ outcome: "reachable"; version: null } | ReaderFailure | ReaderRefusal
		> {
			const ready = await access.ready();
			if (!ready.ok || !config)
				return {
					outcome: "refused",
					reason: ready.ok ? SITE_CRAWL4AI.refusal : ready.reason,
				};
			const result = await crawl4aiRequest(config, { route: "/health" });
			return result.outcome === "response"
				? { outcome: "reachable", version: null }
				: result;
		},
	};
}

export function crawl4aiReaderAccess(config: Crawl4aiConfig) {
	return createCrawl4aiReader(config, false);
}

export function offlineCrawl4aiReaderAccess(config: Crawl4aiConfig) {
	return createCrawl4aiReader(config, true);
}

export function siteReaderAccess(reader: SiteReader | undefined) {
	const ready = async () => {
		const binding = reader ? readerBindings.get(reader) : undefined;
		if (binding?.offline && !binding.configured)
			return { ok: false as const, reason: SITE_CRAWL4AI.refusal };
		if (binding?.offline)
			return (await testRunnerEnabled())
				? { ok: true as const }
				: { ok: false as const, reason: SITE_LIVE_READ.refusal };
		if (!binding && reader?.id === "fake") {
			return (await fakeSiteReaderEnabled(reader))
				? { ok: true as const }
				: { ok: false as const, reason: SITE_LIVE_READ.refusal };
		}
		const missing = siteLiveReadMissingConditions({
			provider: process.env.CRM_BRAND_PROVIDER,
			readerKind: binding?.kind ?? (reader ? "unbound" : undefined),
			entry: SITE_LIVE_READ.approvedReaders.find(
				(entry) => entry.kind === binding?.kind,
			),
			ownerApproval: process.env.CRM_SITE_LIVE_APPROVAL,
			targetGuard: siteTargetGuardSelfCheck().status,
		});
		missing.push("target_admission_not_wired");
		return missing.length
			? { ok: false as const, reason: SITE_LIVE_READ.refusal, missing }
			: { ok: true as const };
	};
	return {
		ready,
		async read(url: URL): ReturnType<SiteReader["read"]> {
			const readiness = await ready();
			if (!readiness.ok)
				return { outcome: "refused", reason: readiness.reason };
			if (!reader)
				return { outcome: "refused", reason: SITE_LIVE_READ.refusal };
			return reader.read(url);
		},
	};
}

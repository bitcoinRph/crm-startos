import { SITE_LIVE_READ } from "./site-config";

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
	if (reader.id !== "fake" || process.env.NODE_ENV !== "test") return false;
	try {
		const module = "bun:test";
		const { expect }: { expect: { hasAssertions(): void } } = await import(
			module
		);
		expect.hasAssertions();
		return true;
	} catch {
		return false;
	}
}

export function siteReaderAccess(reader: SiteReader | undefined) {
	const ready = async () => {
		if (reader?.id === "fake") {
			return (await fakeSiteReaderEnabled(reader))
				? { ok: true as const }
				: { ok: false as const, reason: SITE_LIVE_READ.refusal };
		}
		const missing = siteLiveReadMissingConditions({
			provider: process.env.CRM_BRAND_PROVIDER,
			readerKind: reader?.id,
			entry: SITE_LIVE_READ.approvedReaders.find(
				(entry) => entry.kind === reader?.id,
			),
			ownerApproval: process.env.CRM_SITE_LIVE_APPROVAL,
			targetGuard: "unavailable",
		});
		return missing.length
			? { ok: false as const, reason: SITE_LIVE_READ.refusal, missing }
			: { ok: true as const };
	};
	return {
		ready,
		async read(url: URL): ReturnType<SiteReader["read"]> {
			const readiness = await ready();
			if (!readiness.ok || !reader)
				return { outcome: "refused", reason: SITE_LIVE_READ.refusal };
			return reader.read(url);
		},
	};
}

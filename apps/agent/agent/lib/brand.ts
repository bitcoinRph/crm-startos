import { db, EnrichmentStatus } from "@crm/db";
import { runAsChangeActor } from "@crm/db/change-actor";
import { COMPANY_IMAGE_FIELDS } from "@crm/db/images";
import { mirrorBrandImages } from "./brand-images";
import { brandToUpdate, filledFields, stillFillable } from "./brand-mapping";
import { type BrandSource, selectedBrandSource } from "./brand-source";
import { UNLESS_COMPLETE } from "./enrichment";

export type BrandResult = {
	enriched: boolean;
	provider?: "SITE";
	filled?: string[];
	mirrored?: string[];
	reason?: string;
	retryable?: boolean;
};

export type Spend = (units?: number) => { ok: boolean; reason?: string };

export const FREE: Spend = () => ({ ok: true });

const COMPANY_FIELDS = {
	id: true,
	name: true,
	domain: true,
	description: true,
	logoUrl: true,
	logoDarkUrl: true,
	iconUrl: true,
	iconDarkUrl: true,
	iconTone: true,
	brandColor: true,
	industry: true,
	subIndustry: true,
	city: true,
	stateCode: true,
	country: true,
	countryCode: true,
	phone: true,
	email: true,
	linkedinUrl: true,
	twitterUrl: true,
	githubUrl: true,
	pricingUrl: true,
	careersUrl: true,
} as const;

type BrandInput = {
	companyId: string;
	fresh?: boolean;
	spend?: Spend;
	source?: BrandSource;
};

export function runBrand(input: BrandInput): Promise<BrandResult> {
	return runAsChangeActor({ kind: "AGENT" }, () => enrichBrand(input));
}

async function enrichBrand({
	companyId,
	fresh = false,
	spend = FREE,
	source = selectedBrandSource(),
}: BrandInput): Promise<BrandResult> {
	const company = await db.company.findUnique({
		where: { id: companyId },
		select: COMPANY_FIELDS,
	});

	if (!company) return { enriched: false, reason: "No such company." };

	const readiness = await source.ready();
	if (!readiness.ok) {
		await settle(companyId, EnrichmentStatus.SKIPPED, readiness.reason);
		return { enriched: false, reason: readiness.reason };
	}

	if (!company.domain) {
		await settle(
			companyId,
			EnrichmentStatus.SKIPPED,
			"No domain to look up.",
			UNLESS_COMPLETE,
		);
		return { enriched: false, reason: "No domain on this company." };
	}

	const charge = spend(2);
	if (!charge.ok) return { enriched: false, reason: charge.reason };

	await db.company.updateMany({
		where: { id: companyId, ...UNLESS_COMPLETE },
		data: {
			enrichmentStatus: EnrichmentStatus.RUNNING,
			enrichmentError: null,
		},
	});

	const result = await source.lookup({
		domain: company.domain,
		fresh,
		companyId,
	});

	if (result.outcome === "skipped") {
		await settle(companyId, EnrichmentStatus.SKIPPED, result.reason);
		return { enriched: false, reason: result.reason };
	}

	if (result.outcome === "failed") {
		await settle(companyId, EnrichmentStatus.FAILED, result.reason);
		return {
			enriched: false,
			reason: result.reason,
			retryable: result.retryable,
		};
	}

	const iconPolicy = "siteRead" in result ? "blank-only" : "replace";
	const update = brandToUpdate(result.brand, snapshot(company), iconPolicy);

	const { mirrored } = await mirrorBrandImages(companyId, update);
	if ("siteRead" in result) {
		for (const slot of COMPANY_IMAGE_FIELDS) {
			if (!mirrored.includes(slot)) delete update[slot];
		}
	}

	const filled = await db.$transaction(async (tx) => {
		const current = await tx.company.findUnique({
			where: { id: companyId },
			select: COMPANY_FIELDS,
		});

		if (!current) return null;
		if (current.domain !== company.domain) return false;

		const data = stillFillable(update, snapshot(current), iconPolicy);

		await tx.company.update({
			where: { id: companyId },
			data: {
				...data,
				enrichmentStatus: EnrichmentStatus.COMPLETE,
				enrichedAt: new Date(),
				enrichmentError: null,
			},
		});

		if ("siteRead" in result) {
			await tx.companySiteRead.upsert({
				where: { companyId_pageKey: { companyId, pageKey: "home" } },
				create: { ...result.siteRead, companyId },
				update: result.siteRead,
			});
		} else {
			await tx.companyEnrichment.upsert({
				where: { companyId },
				create: { companyId, raw: result.raw as object },
				update: { raw: result.raw as object, fetchedAt: new Date() },
			});
		}

		return filledFields(data);
	});

	if (filled === false)
		return { enriched: false, reason: "Company domain changed during lookup." };
	if (filled === null) return { enriched: false, reason: "No such company." };

	return {
		enriched: true,
		...("siteRead" in result && { provider: "SITE" as const }),
		filled,
		mirrored: mirrored.filter((slot) => filled.includes(slot)),
	};
}

function snapshot<T extends { name: string; domain: string | null }>(
	company: T,
) {
	return { ...company, nameIsPlaceholder: company.name === company.domain };
}

export function brandOutcome(result: BrandResult): string {
	if (!result.enriched) return result.reason ?? "Nothing to fill.";

	const filled = result.filled ?? [];
	const mirrored = result.mirrored ?? [];

	if (filled.length === 0) {
		return result.provider === "SITE"
			? "No declared site values filled a blank field."
			: "Everything Context.dev returned was already on the record.";
	}

	return `Filled ${filled.join(", ")}.${mirrored.length > 0 ? ` Copied ${mirrored.length} image(s) in-house.` : ""}`;
}

type SettleGuard =
	| typeof UNLESS_COMPLETE
	| { enrichmentStatus: EnrichmentStatus };

async function settle(
	companyId: string,
	status: EnrichmentStatus,
	error: string,
	guard: SettleGuard = { enrichmentStatus: EnrichmentStatus.RUNNING },
): Promise<void> {
	await db.company.updateMany({
		where: { id: companyId, ...guard },
		data: { enrichmentStatus: status, enrichmentError: error },
	});
}

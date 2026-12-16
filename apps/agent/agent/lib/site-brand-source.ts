import { createHash, randomUUID } from "node:crypto";
import { db, Prisma } from "@crm/db";
import {
	type SiteObservations,
	siteObservations,
} from "@crm/validation/site-observations";
import type { BrandSource } from "./brand-source";
import type { Brand } from "./context-dev";
import { SITE_READ } from "./site-config";
import {
	extractSiteObservations,
	type SiteExtractionRefusalReason,
} from "./site-extraction";
import { type SiteReader, siteReaderAccess } from "./site-live-read";

const REFUSAL_MESSAGES = {
	input_limit: "The site page exceeded safe reading limits.",
	structural_limit: "The site page exceeded safe reading limits.",
	array_limit: "The site page exceeded safe reading limits.",
	candidate_limit: "The site page exceeded safe reading limits.",
	evidence_limit: "The site page exceeded safe reading limits.",
	unsafe_page: "The site reader returned an unsupported page address.",
	domain_mismatch: "The site redirected to a different company domain.",
} satisfies Record<SiteExtractionRefusalReason, string>;

export type SiteBrandFound = {
	outcome: "found";
	brand: Brand;
	siteRead: Omit<Prisma.CompanySiteReadUncheckedCreateInput, "companyId">;
};

function observationsToBrand(observations: SiteObservations): Brand {
	const address: NonNullable<Brand["address"]> = {};
	const links: NonNullable<Brand["links"]> = {};
	const brand: Brand = { logos: [], socials: [], address, links };
	for (const { field, value, kind } of observations) {
		if (kind === "site.anchor" || kind === "site.theme") continue;
		switch (field) {
			case "name":
				brand.title = value;
				break;
			case "description":
				brand.description = value;
				break;
			case "logoUrl":
				brand.logos?.push({ url: value, type: "logo", mode: "light" });
				break;
			case "iconUrl":
				brand.logos?.push({ url: value, type: "icon", mode: "light" });
				break;
			case "iconDarkUrl":
				brand.logos?.push({ url: value, type: "icon", mode: "dark" });
				break;
			case "city":
				address.city = value;
				break;
			case "stateCode":
				address.state_code = value;
				break;
			case "country":
				address.country = value;
				break;
			case "countryCode":
				address.country_code = value;
				break;
			case "linkedinUrl":
				brand.socials?.push({ type: "linkedin", url: value });
				break;
			case "twitterUrl":
				brand.socials?.push({ type: "x", url: value });
				break;
			case "githubUrl":
				brand.socials?.push({ type: "github", url: value });
				break;
			case "pricingUrl":
				links.pricing = value;
				break;
			case "careersUrl":
				links.careers = value;
				break;
		}
	}
	return brand;
}

export function siteBrandSource(reader: SiteReader): BrandSource {
	const access = siteReaderAccess(reader);
	return {
		ready: access.ready,
		async lookup({ domain, companyId, fresh }) {
			const readiness = await access.ready();
			if (!readiness.ok)
				return {
					outcome: "skipped",
					reason: readiness.reason,
				};
			const cached = companyId
				? await db.companySiteRead.findUnique({
						where: { companyId_pageKey: { companyId, pageKey: "home" } },
					})
				: null;
			const interval = fresh
				? SITE_READ.freshMinimumIntervalMs
				: SITE_READ.minimumIntervalMs;
			if (
				cached?.domain === domain &&
				cached.lastOutcome === "READ" &&
				cached.lastGoodReadAt &&
				Date.now() - cached.lastGoodReadAt.getTime() < interval
			) {
				const parsed = siteObservations.safeParse(cached.observations);
				if (!parsed.success)
					return {
						outcome: "failed",
						reason: "The site details could not be used safely.",
						retryable: false,
					};
				const observations = parsed.data;
				const { companyId: _companyId, ...siteRead } = cached;
				return {
					outcome: "found",
					brand: observationsToBrand(observations),
					siteRead: {
						...siteRead,
						observations,
						pageCandidates: siteRead.pageCandidates ?? Prisma.JsonNull,
					},
				};
			}
			const page = await access.read(new URL(`https://${domain}/`));
			if (page.outcome === "failed") return page;
			if (page.outcome === "refused")
				return { outcome: "skipped", reason: page.reason };
			if (page.status === 404 || page.status === 410)
				return { outcome: "skipped", reason: "The site has no home page." };
			if (page.status === 429 || (page.status >= 500 && page.status < 600))
				return {
					outcome: "failed",
					reason: "The site did not answer.",
					retryable: true,
				};
			if (page.status < 200 || page.status >= 300)
				return {
					outcome: "failed",
					reason: "The site reader refused the request.",
					retryable: false,
				};
			const extraction = extractSiteObservations({
				html: page.html,
				finalUrl: page.finalUrl,
				expectedDomain: domain,
			});
			if (extraction.refusal)
				return {
					outcome: "skipped",
					reason: REFUSAL_MESSAGES[extraction.refusal],
				};
			const parsed = siteObservations.safeParse(extraction.observations);
			if (!parsed.success)
				return {
					outcome: "failed",
					reason: "The site details could not be used safely.",
					retryable: false,
				};
			const observations = parsed.data;
			const now = new Date();
			return {
				outcome: "found",
				brand: observationsToBrand(observations),
				siteRead: {
					pageKey: "home",
					domain,
					requestedUrl: page.requestedUrl,
					finalUrl: page.finalUrl,
					lastOutcome: "READ",
					httpStatus: page.status,
					reason: null,
					contentHash: createHash("sha256").update(page.html).digest("hex"),
					lastGoodReadAt: now,
					lastAttemptAt: now,
					runId: randomUUID(),
					readerId: reader.id,
					readerVersion: null,
					observations,
					pageCandidates: [],
				},
			};
		},
	};
}

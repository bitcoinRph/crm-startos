export const SITE_READER_UNAVAILABLE =
	"SITE is unavailable because no reader is implemented. No Context.dev fallback is used. " +
	"Live site reads are not approved. Missing: reader_missing, approved_reader_entry_missing, target_guard_unavailable.";

export type BrandProvider =
	| { provider: "CONTEXT_DEV"; reason: null }
	| { provider: "SITE" | null; reason: string };

export function brandProviderFrom(value: string | undefined): BrandProvider {
	if (value === undefined || value === "CONTEXT_DEV") {
		return { provider: "CONTEXT_DEV", reason: null };
	}
	if (value === "SITE") {
		return { provider: "SITE", reason: SITE_READER_UNAVAILABLE };
	}
	return {
		provider: null,
		reason:
			"CRM_BRAND_PROVIDER is invalid. Use exactly CONTEXT_DEV or SITE. No brand provider is selected.",
	};
}

import { brandProviderFrom } from "./brand-config";
import {
	brandByDomain,
	contextDevEnabled,
	type LookupResult,
} from "./context-dev";

import type { SiteBrandFound } from "./site-brand-source";

export type BrandSource = {
	ready(): Promise<{ ok: true } | { ok: false; reason: string }>;
	lookup(input: {
		domain: string;
		fresh: boolean;
		companyId?: string;
	}): Promise<LookupResult | SiteBrandFound>;
};

export const contextBrandSource: BrandSource = {
	async ready() {
		return (await contextDevEnabled())
			? { ok: true }
			: {
					ok: false,
					reason: "Context.dev is not configured, so there is nowhere to look.",
				};
	},
	lookup: ({ domain, fresh }) => brandByDomain(domain, fresh ? 0 : undefined),
};

export function selectedBrandSource(): BrandSource {
	const selection = brandProviderFrom(process.env.CRM_BRAND_PROVIDER);
	if (selection.provider === "CONTEXT_DEV") return contextBrandSource;
	const { reason } = selection;
	return {
		ready: async () => ({ ok: false, reason }),
		lookup: async () => ({ outcome: "skipped", reason }),
	};
}

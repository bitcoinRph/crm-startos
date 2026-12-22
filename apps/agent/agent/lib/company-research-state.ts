import type { companyResearchResult } from "@crm/validation/company-research";
import { defineState } from "eve/context";
import type { z } from "zod";

export const companyResearchState = defineState(
	"crm.company-research.v1",
	() => ({
		result: null as z.infer<typeof companyResearchResult> | null,
		step: null as { id: string; entered: boolean } | null,
		operation: null as {
			companyId: string;
			userId: string;
			sessionId: string;
			reservedAt: number;
			reservedStep: string;
		} | null,
	}),
);

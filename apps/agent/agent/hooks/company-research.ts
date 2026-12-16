import { defineHook } from "eve/hooks";
import {
	companyResearchCompanyId,
	companyResearchOwner,
} from "../lib/company-research-authority";
import { companyResearchState } from "../lib/company-research-state";

export default defineHook({
	events: {
		"step.started"(event, ctx) {
			const companyId = companyResearchCompanyId(ctx);
			if (!companyId || !companyResearchOwner(ctx, companyId)) return;
			companyResearchState.update((state) => ({
				...state,
				step: {
					id: `${event.data.turnId}:${event.data.stepIndex}`,
					entered: false,
				},
			}));
		},
	},
});

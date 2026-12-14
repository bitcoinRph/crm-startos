import { afterEach, expect, it, mock } from "bun:test";
import type { Db } from "@crm/db";
import type { AgentTriggerService } from "../src/agent/agent-trigger.service";
import { CompaniesService } from "../src/companies/companies.service";

afterEach(() => mock.restore());
it("binds the Research action to its signed-in requester instead of a background queue", async () => {
	const requested = mock(async () => ({
		written: true as const,
		activityId: "brief",
	}));
	const queued = mock(async () => true);
	const database = {
		company: {
			findUnique: async () => ({ id: "company", domain: "company.com" }),
		},
	} as unknown as Db;
	const trigger = {
		companyResearchRequested: requested,
		companyRequested: queued,
	} as unknown as AgentTriggerService;
	const service = new CompaniesService(
		database,
		trigger,
		undefined as never,
		undefined as never,
		undefined as never,
		undefined as never,
		undefined as never,
	);
	expect(await service.research("company", "owner")).toEqual({
		ok: true,
		queued: true,
	});
	expect(requested).toHaveBeenCalledWith("company", "owner", undefined);
	expect(queued).not.toHaveBeenCalled();
});

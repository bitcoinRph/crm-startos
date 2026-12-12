import { expect, it, mock } from "bun:test";
import type { AgentAccessService } from "../src/agent/agent-access.service";
import { CompaniesRouter } from "../src/companies/companies.router";
import type { CompaniesService } from "../src/companies/companies.service";
import type { AuthedTrpcContext } from "../src/trpc/context.types";

it("refuses a signed-in non-owner before the Research service", async () => {
	const research = mock(async () => ({ ok: true, queued: true }));
	const service = { research } as unknown as CompaniesService;
	const access = {
		assertMember: async () => "member",
	} as unknown as AgentAccessService;
	const router = new CompaniesRouter(service, access);
	await expect(
		router.research(
			{ user: { id: "member" } } as unknown as AuthedTrpcContext,
			"company",
		),
	).rejects.toMatchObject({ status: 403 });
	expect(research).not.toHaveBeenCalled();
});

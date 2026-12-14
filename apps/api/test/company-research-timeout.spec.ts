import { expect, it } from "bun:test";
import { COMPANY_RESEARCH } from "../../agent/agent/lib/company-research-config";
import { AGENT_DISPATCH } from "../src/agent/agent-dispatch.config";

it("reserves cancellation and response time within the 60-second API request limit", () => {
	expect(COMPANY_RESEARCH.timeoutMs).toBeLessThan(
		AGENT_DISPATCH.research.timeoutMs,
	);
	expect(AGENT_DISPATCH.research.timeoutMs).toBeLessThan(60_000);
	expect(
		AGENT_DISPATCH.research.timeoutMs - COMPANY_RESEARCH.timeoutMs,
	).toBeGreaterThanOrEqual(5_000);
});

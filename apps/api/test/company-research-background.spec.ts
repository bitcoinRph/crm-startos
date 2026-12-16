import { afterEach, expect, it, mock, spyOn } from "bun:test";
import type { Db } from "@crm/db";
import { AgentTriggerService } from "../src/agent/agent-trigger.service";

type BackgroundEnqueuer = {
	enqueue(input: { kind: string }, required?: boolean): Promise<boolean>;
};

afterEach(() => mock.restore());
it("retains automatic brand work without producing unbound company profiles", async () => {
	const trigger = new AgentTriggerService({} as Db);
	const enqueue = spyOn(
		trigger as unknown as BackgroundEnqueuer,
		"enqueue",
	).mockResolvedValue(true);
	await trigger.companyCreated("company");
	await trigger.companyRequested("company", "fresh brand");
	expect(enqueue.mock.calls.map(([input]) => input.kind)).toEqual([
		"brand",
		"brand",
	]);
});

import { expect, it } from "bun:test";
import { brief } from "../agent/lib/dispatch";
import type { LeasedTask } from "../agent/lib/tasks";

it("instructs legacy company-profile tasks not to write automatic research briefs", () => {
	const message = brief({
		kind: "company-profile",
		attempts: 1,
		reason: "old task",
	} as LeasedTask);
	expect(message).toContain("Do not write a research brief");
});

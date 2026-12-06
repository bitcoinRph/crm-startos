import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { db } from "@crm/db";
import * as capabilities from "../agent/lib/capabilities";
import { focus } from "../agent/lib/focus";
import researchCompany from "../agent/tools/research_company";

const person = (
	principalId: string,
	attributes: Record<string, string> = {},
	principalType = "user",
) => ({ principalId, principalType, attributes });

const originalMember = db.member;
afterEach(() => {
	Object.assign(db, { member: originalMember });
	mock.restore();
});

it.each([
	[
		"runtime",
		person("runtime", {}, "service"),
		person("runtime", {}, "service"),
	],
	[
		"builder",
		person("owner", { purpose: "builder" }),
		person("owner", { purpose: "builder" }),
	],
	[
		"runner",
		person("owner", { purpose: "team-agent" }),
		person("owner", { purpose: "team-agent" }),
	],
	["task", person("owner", { taskId: "task" }), person("owner")],
	["initiating task", person("owner"), person("owner", { taskId: "task" })],
	["changed caller", person("other"), person("owner")],
] as const)(
	"refuses %s before capabilities, budget or network",
	async (_name, current, initiator) => {
		const membership = mock(async () => ({ role: "owner" }));
		Object.assign(db, { member: { findUnique: membership } });
		const key = spyOn(capabilities, "contextDevKey").mockResolvedValue(null);
		const spend = spyOn(focus, "get");
		const network = spyOn(globalThis, "fetch").mockRejectedValue(
			new Error("UNEXPECTED_NETWORK"),
		);
		const ctx = {
			session: { auth: { current, initiator } },
		} as unknown as Parameters<typeof researchCompany.execute>[1];
		const result = await researchCompany.execute({ companyId: "company" }, ctx);
		expect(membership).not.toHaveBeenCalled();
		expect(result).toEqual({
			written: false,
			reason: "Research requires the signed-in owner's request.",
		});
		expect(key).not.toHaveBeenCalled();
		expect(spend).not.toHaveBeenCalled();
		expect(network).not.toHaveBeenCalled();
	},
);

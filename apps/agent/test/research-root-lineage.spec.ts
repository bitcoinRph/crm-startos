import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { db } from "@crm/db";
import * as ai from "ai";
import * as selection from "../agent/lib/codex/selection";
import { focus } from "../agent/lib/focus";
import * as reader from "../agent/lib/site-live-read";
import researchCompany from "../agent/tools/research_company";

const principal = (
	attributes = { purpose: "company-research", companyId: "company" },
	principalId = "owner",
	authenticator = "crm-company-research",
) => ({ attributes, principalId, principalType: "user", authenticator });
const original = {
	member: db.member,
	activity: db.activity,
	trackingCounter: db.trackingCounter,
};
afterEach(() => {
	Object.assign(db, original);
	mock.restore();
});

const parent = {
	callId: "call",
	sessionId: "parent",
	rootSessionId: "root",
	turn: { id: "turn", sequence: 0 },
};
const cases = [
	["inherited child", principal(), principal(), parent],
	["null lineage", principal(), principal(), null],
	[
		"missing initiator purpose",
		principal(),
		principal({ companyId: "company" } as never),
		undefined,
	],
	[
		"builder initiator",
		principal(),
		principal({
			purpose: "company-research",
			companyId: "company",
			builderOperation: "builder",
		} as never),
		undefined,
	],
	[
		"run current",
		principal({
			purpose: "company-research",
			companyId: "company",
			runId: "run",
		} as never),
		principal(),
		undefined,
	],
	[
		"non-user current",
		{ ...principal(), principalType: "service" },
		principal(),
		undefined,
	],
	[
		"non-user initiator",
		principal(),
		{ ...principal(), principalType: "service" },
		undefined,
	],
	[
		"ordinary root",
		principal({ purpose: "research", companyId: "company" }),
		principal({ purpose: "research", companyId: "company" }),
		undefined,
	],
	[
		"missing current purpose",
		principal({ companyId: "company" } as never),
		principal(),
		undefined,
	],
	[
		"changed current company",
		principal({ purpose: "company-research", companyId: "other" }),
		principal(),
		undefined,
	],
	["divergent current", principal(undefined, "other"), principal(), undefined],
	[
		"API key origin",
		principal(undefined, "owner", "crm-app"),
		principal(undefined, "owner", "crm-app"),
		undefined,
	],
	[
		"untrusted current",
		principal(undefined, "owner", "local-dev"),
		principal(),
		undefined,
	],
	[
		"untrusted initiator",
		principal(),
		principal(undefined, "owner", "crm-app"),
		undefined,
	],
	[
		"task attribute",
		principal({
			purpose: "company-research",
			companyId: "company",
			taskId: "task",
		} as never),
		principal(),
		undefined,
	],
] as const;

it.each(cases)(
	"refuses %s before any research effect",
	async (_name, current, initiator, lineage) => {
		const membership = mock(async () => ({ role: "owner" }));
		const writes = mock(async () => {
			throw new Error("unauthorized write");
		});
		Object.assign(db, {
			member: { findUnique: membership },
			activity: { create: writes },
			trackingCounter: { create: writes },
		});
		const binding = spyOn(selection, "codexBindingFor").mockResolvedValue(null);
		const model = spyOn(ai, "generateText");
		const budget = spyOn(focus, "get");
		const factory = spyOn(reader, "crawl4aiReaderAccess");
		const network = spyOn(globalThis, "fetch");
		const result = await researchCompany.execute({ companyId: "company" }, {
			session: { id: "session", parent: lineage, auth: { current, initiator } },
		} as never);
		expect(membership).not.toHaveBeenCalled();
		expect(result).toEqual({
			written: false,
			reason: "Research requires the signed-in owner's request.",
		});
		expect(budget).not.toHaveBeenCalled();
		expect(factory).not.toHaveBeenCalled();
		expect(network).not.toHaveBeenCalled();
		expect(binding).not.toHaveBeenCalled();
		expect(model).not.toHaveBeenCalled();
		expect(writes).not.toHaveBeenCalled();
	},
);

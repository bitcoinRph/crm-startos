import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { db } from "@crm/db";
import * as ai from "ai";
import * as capabilities from "../agent/lib/capabilities";
import { focus } from "../agent/lib/focus";
import * as live from "../agent/lib/site-live-read";
import * as staticReader from "../agent/lib/site-static-reader";
import researchCompany, {
	researchCompanyForOwner,
} from "../agent/tools/research_company";

const delegates = {
	company: db.company,
	activity: db.activity,
	member: db.member,
	codexConnection: db.codexConnection,
};
const principal = {
	principalType: "user",
	principalId: "owner-test",
	attributes: {},
};
const ctx = {
	session: { auth: { current: principal, initiator: principal } },
} as unknown as Parameters<typeof researchCompany.execute>[1];

afterEach(() => {
	Object.assign(db, delegates);
	mock.restore();
});

function setup(spent = 0) {
	let state: ReturnType<typeof focus.get> = {
		contactId: null,
		companyId: "company-test",
		sessionId: null,
		taskKind: null,
		spent,
		budget: 4,
		exhausted: false,
	};
	spyOn(focus, "get").mockImplementation(() => state);
	spyOn(focus, "update").mockImplementation((fn) => {
		state = fn(state);
	});
	const key = spyOn(capabilities, "contextDevKey").mockResolvedValue(
		"unused-context-key",
	);
	const network = spyOn(globalThis, "fetch").mockRejectedValue(
		new Error("UNEXPECTED_NETWORK"),
	);
	const member = mock(async () => ({ role: "owner" }));
	const binding = mock(async () => ({
		status: "ACTIVE",
		kind: "CHATGPT",
		modelId: "gpt-test",
		modelContextWindowTokens: 262144,
	}));
	Object.assign(db, {
		member: { findUnique: member },
		codexConnection: { findUnique: binding },
		company: {
			findUnique: async () => ({
				id: "company-test",
				name: "Test Company",
				domain: "company.com",
				website: "https://company.com/",
				ownerId: "owner-test",
			}),
		},
	});
	const reader = live.crawl4aiReaderAccess({ origin: "", token: "" });
	spyOn(live, "crawl4aiReaderAccess").mockReturnValue({
		...reader,
		ready: async () => ({ ok: true as const }),
	});
	const read = spyOn(staticReader, "readStaticSite").mockResolvedValue({
		outcome: "refused",
		status: "SKIPPED",
		reason: "page_missing",
		retryable: false,
	});
	return { key, network, member, binding, read };
}

describe("research_company owner capability and budget", () => {
	it.each([
		["missing options", undefined],
		["missing charge", {}],
		["null charge", { charge: null }],
	] as const)(
		"refuses %s before site, Crawl4AI, Codex or activity calls",
		async (_name, options) => {
			const mocks = setup();
			const reader = spyOn(live, "crawl4aiReaderAccess");
			const model = spyOn(ai, "generateText").mockRejectedValue(
				new Error("UNEXPECTED_MODEL"),
			);
			const activity = mock(async () => ({ id: "unexpected-activity" }));
			Object.assign(db, { activity: { create: activity } });
			const result = await Reflect.apply(researchCompanyForOwner, undefined, [
				"company-test",
				"owner-test",
				options,
			]);
			expect(mocks.read).not.toHaveBeenCalled();
			expect(reader).not.toHaveBeenCalled();
			expect(model).not.toHaveBeenCalled();
			expect(activity).not.toHaveBeenCalled();
			expect(mocks.network).not.toHaveBeenCalled();
			expect(focus.get().spent).toBe(0);
			expect(result).toEqual({
				written: false,
				reason: "Research requires managed session budget authority.",
			});
		},
	);
	it.each([0, 4])(
		"refuses a missing human request without spending from %i units",
		async (spent) => {
			const mocks = setup(spent);
			expect(
				await researchCompany.execute(
					{ companyId: "company-test" },
					undefined as never,
				),
			).toEqual({
				written: false,
				reason: "Research requires the signed-in owner's request.",
			});
			expect(mocks.member).not.toHaveBeenCalled();
			expect(mocks.key).not.toHaveBeenCalled();
			expect(focus.get()).toMatchObject({ spent, exhausted: false });
			expect(mocks.read).not.toHaveBeenCalled();
			expect(mocks.network).not.toHaveBeenCalled();
		},
	);
	it("refuses a non-owner before the connection lookup", async () => {
		const mocks = setup();
		mocks.member.mockResolvedValue({ role: "member" });
		expect(
			await researchCompany.execute({ companyId: "company-test" }, ctx),
		).toMatchObject({
			written: false,
			reason: "Research requires the signed-in owner's request.",
		});
		expect(mocks.binding).not.toHaveBeenCalled();
		expect(mocks.read).not.toHaveBeenCalled();
		expect(focus.get().spent).toBe(0);
	});
});

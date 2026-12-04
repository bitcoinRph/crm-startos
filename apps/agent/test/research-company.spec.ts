import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { ActivityType, db } from "@crm/db";
import * as capabilities from "../agent/lib/capabilities";
import * as contextDev from "../agent/lib/context-dev";
import { focus } from "../agent/lib/focus";
import researchCompany from "../agent/tools/research_company";

const delegates = {
	company: db.company,
	activity: db.activity,
	user: db.user,
};

afterEach(() => {
	Object.assign(db, delegates);
	mock.restore();
});

function setup(configured: boolean, spent = 0) {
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
	const update = spyOn(focus, "update").mockImplementation((fn) => {
		state = fn(state);
	});
	const key = spyOn(capabilities, "contextDevKey").mockResolvedValue(
		configured ? "synthetic-company-research-key" : null,
	);
	const findUnique = mock(async () => ({
		id: "company-test",
		name: "Test Company",
		domain: "company.example.test",
		website: "https://company.example.test",
		ownerId: "owner-test",
	}));
	const create = mock(async () => ({ id: "activity-test" }));
	const companyUpdate = mock(async () => ({}));
	const author = mock(async () => null);
	Object.assign(db, {
		company: { findUnique, update: companyUpdate },
		activity: { create },
		user: { findFirst: author },
	});
	const extract = spyOn(contextDev, "extract").mockResolvedValue({
		outcome: "failed",
		reason: "Extraction failed.",
	});
	const fetch = spyOn(globalThis, "fetch").mockRejectedValue(
		new Error("Network calls are not allowed in this test."),
	);
	return {
		update,
		key,
		findUnique,
		create,
		companyUpdate,
		author,
		extract,
		fetch,
	};
}

describe("research_company capability and budget", () => {
	it.each([0, 4])(
		"returns the standard unavailable result without spending from %i units",
		async (spent) => {
			const mocks = setup(false, spent);

			expect(
				await researchCompany.execute({ companyId: "company-test" }),
			).toEqual({
				written: false,
				...capabilities.unavailable(capabilities.CONTEXT_DEV_SOURCE),
			});
			expect(mocks.key).toHaveBeenCalledTimes(1);
			expect(mocks.findUnique).not.toHaveBeenCalled();
			expect(focus.get()).toMatchObject({ spent, exhausted: false });
			expect(mocks.update).not.toHaveBeenCalled();
			expect(mocks.extract).not.toHaveBeenCalled();
			expect(mocks.create).not.toHaveBeenCalled();
			expect(mocks.companyUpdate).not.toHaveBeenCalled();
			expect(mocks.fetch).not.toHaveBeenCalled();
		},
	);

	it("charges two units and writes the same brief when configured", async () => {
		const mocks = setup(true);
		mocks.extract.mockImplementation(async () => {
			expect(focus.get().spent).toBe(2);
			return {
				outcome: "found",
				data: { positioning: "Sells test equipment." },
			};
		});

		expect(
			await researchCompany.execute({ companyId: "company-test" }),
		).toEqual({
			written: true,
			activityId: "activity-test",
		});
		expect(focus.get()).toMatchObject({ spent: 2, exhausted: false });
		expect(mocks.extract).toHaveBeenCalledTimes(1);
		expect(mocks.extract).toHaveBeenCalledWith(
			"https://company.example.test",
			expect.objectContaining({ type: "object", required: ["positioning"] }),
			expect.stringContaining("preparing for a first call"),
		);
		expect(mocks.create).toHaveBeenCalledWith({
			data: {
				type: ActivityType.ENRICHMENT,
				subject: "Research brief — Test Company",
				body: "Sells test equipment.",
				occurredAt: expect.any(Date),
				companyId: "company-test",
				createdById: "owner-test",
				meta: {
					source: "context.dev",
					endpoint: "web/extract",
					creditCost: 10,
					agent: "people-research",
				},
			},
			select: { id: true },
		});
		expect(mocks.companyUpdate).toHaveBeenCalledWith({
			where: { id: "company-test" },
			data: { lastActivityAt: expect.any(Date) },
		});
		expect(mocks.author).not.toHaveBeenCalled();
		expect(mocks.fetch).not.toHaveBeenCalled();
	});

	it("keeps the charge and failure result when configured extraction fails", async () => {
		const mocks = setup(true);

		expect(
			await researchCompany.execute({ companyId: "company-test" }),
		).toEqual({
			written: false,
			reason: "Extraction failed.",
		});
		expect(focus.get().spent).toBe(2);
		expect(mocks.extract).toHaveBeenCalledTimes(1);
		expect(mocks.create).not.toHaveBeenCalled();
		expect(mocks.companyUpdate).not.toHaveBeenCalled();
		expect(mocks.fetch).not.toHaveBeenCalled();
	});

	it("still stops configured research when the budget is spent", async () => {
		const mocks = setup(true, 4);

		expect(
			await researchCompany.execute({ companyId: "company-test" }),
		).toEqual({
			written: false,
			reason:
				"Research budget for this contact is spent (4/4). " +
				"Write up what you already have, or schedule a recheck with a reason. Do not keep looking.",
		});
		expect(focus.get()).toMatchObject({ spent: 4, exhausted: true });
		expect(mocks.extract).not.toHaveBeenCalled();
		expect(mocks.create).not.toHaveBeenCalled();
		expect(mocks.companyUpdate).not.toHaveBeenCalled();
		expect(mocks.fetch).not.toHaveBeenCalled();
	});
});

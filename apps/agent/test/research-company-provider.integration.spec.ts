import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	mock,
	spyOn,
} from "bun:test";
import { ActivityType, db, EnrichmentStatus } from "@crm/db";
import { readContextDevKey, writeContextDevKey } from "@crm/db/settings";
import { runBrand } from "../agent/lib/brand";
import { CONTEXT_DEV, enabled } from "../agent/lib/capabilities";
import { focus } from "../agent/lib/focus";
import researchCompany from "../agent/tools/research_company";

let savedProvider: string | undefined;
let hadProvider: boolean;
let storedKey: string | null;
let companyId: string | undefined;
let userId: string | undefined;
let state: ReturnType<typeof focus.get>;
let network: ReturnType<typeof spyOn<typeof globalThis, "fetch">>;

beforeEach(async () => {
	hadProvider = Object.hasOwn(process.env, "CRM_BRAND_PROVIDER");
	savedProvider = process.env.CRM_BRAND_PROVIDER;
	storedKey = await readContextDevKey(db);
	state = {
		contactId: null,
		companyId: null,
		sessionId: null,
		taskKind: null,
		spent: 0,
		budget: 4,
		exhausted: false,
	};
	spyOn(focus, "get").mockImplementation(() => state);
	spyOn(focus, "update").mockImplementation((fn) => {
		state = fn(state);
	});
	network = spyOn(globalThis, "fetch").mockRejectedValue(
		new Error("NETWORK_FORBIDDEN"),
	);
});

afterEach(async () => {
	mock.restore();
	if (savedProvider === undefined) delete process.env.CRM_BRAND_PROVIDER;
	else process.env.CRM_BRAND_PROVIDER = savedProvider;
	expect(Object.hasOwn(process.env, "CRM_BRAND_PROVIDER")).toBe(hadProvider);
	expect(process.env.CRM_BRAND_PROVIDER).toBe(savedProvider);
	await writeContextDevKey(db, storedKey ?? "");
	if (companyId) {
		await db.activity.deleteMany({ where: { companyId } });
		await db.company.delete({ where: { id: companyId } });
		companyId = undefined;
	}
	if (userId) {
		await db.user.delete({ where: { id: userId } });
		userId = undefined;
	}
});

describe("company research independent of the brand provider", () => {
	it.each([
		{ provider: "SITE", reason: "no reader is implemented" },
		{ provider: "INVALID", reason: "CRM_BRAND_PROVIDER is invalid" },
	])(
		"writes its own Context.dev brief with $provider selected",
		async ({ provider, reason }) => {
			process.env.CRM_BRAND_PROVIDER = provider;
			await writeContextDevKey(db, `synthetic-company-research-${provider}`);
			userId = `research-provider-${crypto.randomUUID()}`;
			await db.user.create({
				data: { id: userId, name: "Test Rep", email: `${userId}@example.test` },
			});
			const company = await db.company.create({
				data: {
					name: "Test Company",
					domain: "company.example.test",
					website: "https://company.example.test",
					ownerId: userId,
				},
			});
			companyId = company.id;
			state.companyId = company.id;
			const brandSpend = mock(() => ({ ok: true }));

			expect(await enabled(CONTEXT_DEV)).toBe(false);
			expect(
				await runBrand({ companyId: company.id, spend: brandSpend }),
			).toEqual({
				enriched: false,
				reason: expect.stringContaining(reason),
			});
			expect(brandSpend).not.toHaveBeenCalled();
			expect(network).not.toHaveBeenCalled();
			network.mockImplementation(async () => {
				expect(state.spent).toBe(2);
				return Response.json({
					data: { positioning: "Sells test equipment." },
				});
			});

			expect(await researchCompany.execute({ companyId: company.id })).toEqual({
				written: true,
				activityId: expect.any(String),
			});
			expect(state).toMatchObject({ spent: 2, exhausted: false });
			expect(network).toHaveBeenCalledTimes(1);
			expect(String(network.mock.calls[0]?.[0])).toBe(
				"https://api.context.dev/v1/web/extract",
			);
			expect(network.mock.calls[0]?.[1]?.method).toBe("POST");
			expect(
				JSON.parse(String(network.mock.calls[0]?.[1]?.body)),
			).toMatchObject({
				url: "https://company.example.test",
				schema: { type: "object", required: ["positioning"] },
				instructions: expect.stringContaining("preparing for a first call"),
				maxPages: 8,
			});
			expect(
				await db.activity.findMany({ where: { companyId: company.id } }),
			).toEqual([
				expect.objectContaining({
					type: ActivityType.ENRICHMENT,
					subject: "Research brief — Test Company",
					body: "Sells test equipment.",
					createdById: userId,
					meta: {
						source: "context.dev",
						endpoint: "web/extract",
						creditCost: 10,
						agent: "people-research",
					},
				}),
			]);
			expect(await enabled(CONTEXT_DEV)).toBe(false);
			expect(
				await runBrand({ companyId: company.id, spend: brandSpend }),
			).toEqual({
				enriched: false,
				reason: expect.stringContaining(reason),
			});
			expect(brandSpend).not.toHaveBeenCalled();
			expect(network).toHaveBeenCalledTimes(1);
			expect(
				await db.company.findUnique({ where: { id: company.id } }),
			).toMatchObject({
				enrichmentStatus: EnrichmentStatus.PENDING,
				description: null,
				lastActivityAt: expect.any(Date),
			});
			expect(
				await db.companyEnrichment.count({ where: { companyId: company.id } }),
			).toBe(0);
		},
	);
});
